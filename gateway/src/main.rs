use std::str::FromStr;
use std::sync::Arc;
use std::time::{Duration, Instant};

use llm_gateway::config::{new_store, run_poller};
use llm_gateway::proxy::{build_router, AppState};
use llm_gateway::routing::RoutingState;
use llm_gateway::usage::{RedisSink, UsageSink};
use tokio::sync::Notify;

const DEFAULT_HOST: &str = "0.0.0.0";
const DEFAULT_PORT: u16 = 8081;
const DEFAULT_REDIS_URL: &str = "redis://redis:6379";
const DEFAULT_USAGE_STREAM: &str = "wechat:llm:usage:events";
const DEFAULT_POLL_INTERVAL_MS: u64 = 2000;
const DEFAULT_CONNECT_TIMEOUT_MS: u64 = 10000;
const DEFAULT_UPSTREAM_TIMEOUT_MS: u64 = 300000;
const DEFAULT_ROUTING_WINDOW_MS: u64 = 60000;
const MIN_POLL_INTERVAL_MS: u64 = 10;
const MIN_TIMEOUT_MS: u64 = 1;
const MIN_ROUTING_WINDOW_MS: u64 = 1;
const REDIS_WRITE_TIMEOUT: Duration = Duration::from_secs(2);
const SHUTDOWN_GRACE: Duration = Duration::from_secs(15);

struct Settings {
    host: String,
    port: u16,
    config_url: String,
    gateway_token: String,
    agent_secret: String,
    redis_url: String,
    usage_stream: String,
    poll_interval: Duration,
    connect_timeout: Duration,
    upstream_timeout: Duration,
    stream_idle_timeout: Duration,
    routing_window: Duration,
}

fn required_env(name: &str) -> Result<String, String> {
    match std::env::var(name) {
        Ok(value) if !value.trim().is_empty() => Ok(value),
        _ => Err(format!("{name} is required")),
    }
}

fn optional_env(name: &str) -> Option<String> {
    std::env::var(name)
        .ok()
        .filter(|value| !value.trim().is_empty())
}

fn parse_env<T: FromStr>(name: &str, default: T) -> Result<T, String> {
    match optional_env(name) {
        Some(raw) => raw
            .trim()
            .parse::<T>()
            .map_err(|_| format!("{name} must be a valid value")),
        None => Ok(default),
    }
}

impl Settings {
    fn from_env() -> Result<Self, String> {
        let config_url = required_env("HUB_CONFIG_URL")?;
        match reqwest::Url::parse(&config_url) {
            Ok(url) if matches!(url.scheme(), "http" | "https") => {}
            _ => return Err("HUB_CONFIG_URL must be an http:// or https:// URL".to_owned()),
        }
        let poll_interval_ms = parse_env("CONFIG_POLL_INTERVAL_MS", DEFAULT_POLL_INTERVAL_MS)?;
        let connect_timeout_ms =
            parse_env("UPSTREAM_CONNECT_TIMEOUT_MS", DEFAULT_CONNECT_TIMEOUT_MS)?;
        let upstream_timeout_ms = parse_env("UPSTREAM_TIMEOUT_MS", DEFAULT_UPSTREAM_TIMEOUT_MS)?;
        let stream_idle_timeout_ms =
            parse_env("UPSTREAM_STREAM_IDLE_TIMEOUT_MS", upstream_timeout_ms)?;
        let routing_window_ms = parse_env("ROUTING_WINDOW_MS", DEFAULT_ROUTING_WINDOW_MS)?;
        Ok(Self {
            host: optional_env("HOST").unwrap_or_else(|| DEFAULT_HOST.to_owned()),
            port: parse_env("PORT", DEFAULT_PORT)?,
            config_url,
            gateway_token: required_env("LLM_GATEWAY_TOKEN")?,
            agent_secret: required_env("LLM_GATEWAY_AGENT_SECRET")?,
            redis_url: optional_env("REDIS_URL").unwrap_or_else(|| DEFAULT_REDIS_URL.to_owned()),
            usage_stream: optional_env("USAGE_STREAM")
                .unwrap_or_else(|| DEFAULT_USAGE_STREAM.to_owned()),
            poll_interval: Duration::from_millis(poll_interval_ms.max(MIN_POLL_INTERVAL_MS)),
            connect_timeout: Duration::from_millis(connect_timeout_ms.max(MIN_TIMEOUT_MS)),
            upstream_timeout: Duration::from_millis(upstream_timeout_ms.max(MIN_TIMEOUT_MS)),
            stream_idle_timeout: Duration::from_millis(stream_idle_timeout_ms.max(MIN_TIMEOUT_MS)),
            routing_window: Duration::from_millis(routing_window_ms.max(MIN_ROUTING_WINDOW_MS)),
        })
    }
}

async fn shutdown_signal() {
    let ctrl_c = async {
        let _ = tokio::signal::ctrl_c().await;
    };
    #[cfg(unix)]
    let terminate = async {
        match tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
            Ok(mut signal) => {
                signal.recv().await;
            }
            Err(_) => std::future::pending::<()>().await,
        }
    };
    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();
    tokio::select! {
        _ = ctrl_c => {}
        _ = terminate => {}
    }
    eprintln!("[gateway] shutdown signal received");
}

async fn run() -> Result<(), String> {
    let settings = Settings::from_env()?;
    let http = reqwest::Client::builder()
        .connect_timeout(settings.connect_timeout)
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| "failed to build the HTTP client".to_owned())?;
    let sink: Arc<dyn UsageSink> = Arc::new(RedisSink::new(
        &settings.redis_url,
        settings.usage_stream.clone(),
        REDIS_WRITE_TIMEOUT,
    ));
    let store = new_store();
    let state = Arc::new(AppState {
        config: store.clone(),
        agent_secret: settings.agent_secret.clone().into_bytes(),
        sink,
        http: http.clone(),
        upstream_timeout: settings.upstream_timeout,
        stream_idle_timeout: settings.stream_idle_timeout,
        routing: RoutingState::new(settings.routing_window.as_millis() as u64),
        started: Instant::now(),
    });
    let router = build_router(state);
    let listener = tokio::net::TcpListener::bind((settings.host.as_str(), settings.port))
        .await
        .map_err(|error| format!("failed to bind {}:{}: {error}", settings.host, settings.port))?;
    let local_addr = listener
        .local_addr()
        .map_err(|error| format!("failed to read the listen address: {error}"))?;
    eprintln!(
        "[gateway] listening addr={local_addr} configUrl={} pollIntervalMs={} upstreamConnectTimeoutMs={} upstreamTimeoutMs={} streamIdleTimeoutMs={} routingWindowMs={} usageStream={}",
        settings.config_url,
        settings.poll_interval.as_millis(),
        settings.connect_timeout.as_millis(),
        settings.upstream_timeout.as_millis(),
        settings.stream_idle_timeout.as_millis(),
        settings.routing_window.as_millis(),
        settings.usage_stream
    );
    let poller = tokio::spawn(run_poller(
        store,
        http,
        settings.config_url,
        settings.gateway_token,
        settings.poll_interval,
    ));
    let signal = Arc::new(Notify::new());
    let signal_for_server = signal.clone();
    let server = axum::serve(listener, router).with_graceful_shutdown(async move {
        shutdown_signal().await;
        signal_for_server.notify_waiters();
    });
    tokio::select! {
        result = server => {
            poller.abort();
            result.map_err(|error| format!("server error: {error}"))?;
        }
        _ = async {
            signal.notified().await;
            tokio::time::sleep(SHUTDOWN_GRACE).await;
        } => {
            poller.abort();
            eprintln!("[gateway] graceful shutdown timed out; exiting");
        }
    }
    tokio::time::sleep(Duration::from_millis(200)).await;
    eprintln!("[gateway] stopped");
    Ok(())
}

#[tokio::main]
async fn main() {
    if let Err(message) = run().await {
        eprintln!("[gateway] fatal: {message}");
        std::process::exit(1);
    }
}
