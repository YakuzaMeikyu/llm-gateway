use std::net::SocketAddr;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use axum::body::Body;
use axum::extract::{Request, State};
use axum::http::{HeaderMap, HeaderValue, StatusCode};
use axum::response::Response;
use axum::Router;
use bytes::Bytes;
use futures_util::{stream, StreamExt};
use llm_gateway::auth::sign_agent_token;
use llm_gateway::config::{fetch_snapshot, new_store, run_poller, ConfigStore, PollError, Snapshot};
use llm_gateway::pricing::local_date_string;
use llm_gateway::proxy::{build_router, AppState};
use llm_gateway::routing::RoutingState;
use llm_gateway::usage::{RedisSink, UsageSink};
use serde_json::{json, Value};
use tokio::net::TcpListener;
use tokio::task::JoinHandle;

const SECRET: &[u8] = b"test-agent-secret";
const CONFIG_TOKEN: &str = "test-gateway-token";
const PROVIDER_A_KEY: &str = "sk-test-provider-a";
const PROVIDER_B_KEY: &str = "sk-test-provider-b";

const JSON_RESPONSE_BODY: &str = r#"{"id":"chatcmpl-mock","object":"chat.completion","model":"model-a-1","choices":[{"index":0,"message":{"role":"assistant","content":"hello"},"finish_reason":"stop"}],"usage":{"prompt_tokens":12,"completion_tokens":34,"total_tokens":46}}"#;
const JSON_RESPONSE_CACHE_BODY: &str = r#"{"id":"chatcmpl-cache","object":"chat.completion","model":"model-a-1","choices":[{"index":0,"message":{"role":"assistant","content":"cached"},"finish_reason":"stop"}],"usage":{"prompt_tokens":100,"completion_tokens":20,"total_tokens":120,"prompt_tokens_details":{"cached_tokens":60},"cache_creation_input_tokens":10}}"#;
const JSON_RESPONSE_ANTHROPIC_BODY: &str = r#"{"id":"msg-cache","type":"message","role":"assistant","model":"model-a-1","content":[{"type":"text","text":"cached"}],"usage":{"input_tokens":10,"cache_creation_input_tokens":100,"cache_read_input_tokens":200,"output_tokens":50}}"#;
const ERROR_500_BODY: &str = r#"{"error":{"message":"provider exploded","type":"server_error"}}"#;

const SSE_CHUNK_1: &str = "data: {\"id\":\"chatcmpl-stream\",\"object\":\"chat.completion.chunk\",\"choices\":[{\"index\":0,\"delta\":{\"content\":\"hel\"}}]}\n\n";
const SSE_CHUNK_2: &str = "data: {\"id\":\"chatcmpl-stream\",\"object\":\"chat.completion.chunk\",\"choices\":[{\"index\":0,\"delta\":{\"content\":\"lo\"}}]}\n\n";
const SSE_CHUNK_USAGE: &str = "data: {\"id\":\"chatcmpl-stream\",\"object\":\"chat.completion.chunk\",\"choices\":[],\"usage\":{\"prompt_tokens\":7,\"completion_tokens\":9,\"total_tokens\":16}}\n\n";
const SSE_CHUNK_DONE: &str = "data: [DONE]\n\n";
const SSE_ERROR_CHUNK_1: &str = "data: {\"id\":\"chatcmpl-err\",\"object\":\"chat.completion.chunk\",\"choices\":[{\"index\":0,\"delta\":{\"content\":\"partial\"}}]}\n\n";
const SSE_ERROR_CHUNK_2: &str = "data: {\"error\":{\"message\":\"stream exploded\",\"type\":\"server_error\"}}\n\n";
const SSE_SLOW_CHUNK: &str = "data: {\"id\":\"chatcmpl-slow\",\"choices\":[{\"index\":0,\"delta\":{\"content\":\"x\"}}]}\n\n";
const SSE_CACHE_CHUNK_1: &str = "data: {\"id\":\"chatcmpl-cache-stream\",\"object\":\"chat.completion.chunk\",\"choices\":[{\"index\":0,\"delta\":{\"content\":\"ca\"}}]}\n\n";
const SSE_CACHE_CHUNK_2: &str = "data: {\"id\":\"chatcmpl-cache-stream\",\"object\":\"chat.completion.chunk\",\"choices\":[{\"index\":0,\"delta\":{\"content\":\"ched\"}}]}\n\n";
const SSE_CACHE_CHUNK_USAGE: &str = "data: {\"id\":\"chatcmpl-cache-stream\",\"object\":\"chat.completion.chunk\",\"choices\":[],\"usage\":{\"prompt_tokens\":100,\"completion_tokens\":10,\"total_tokens\":110,\"prompt_cache_hit_tokens\":60,\"prompt_cache_miss_tokens\":40}}\n\n";
const SSE_SLOW_CACHE_USAGE_CHUNK: &str = "data: {\"id\":\"chatcmpl-slow-cache\",\"choices\":[],\"usage\":{\"prompt_tokens\":100,\"completion_tokens\":20,\"total_tokens\":120,\"prompt_cache_hit_tokens\":60,\"prompt_cache_miss_tokens\":40}}\n\n";

const SSE_CACHE_FULL_BODY: &str = concat!(
    "data: {\"id\":\"chatcmpl-cache-stream\",\"object\":\"chat.completion.chunk\",\"choices\":[{\"index\":0,\"delta\":{\"content\":\"ca\"}}]}\n\n",
    "data: {\"id\":\"chatcmpl-cache-stream\",\"object\":\"chat.completion.chunk\",\"choices\":[{\"index\":0,\"delta\":{\"content\":\"ched\"}}]}\n\n",
    "data: {\"id\":\"chatcmpl-cache-stream\",\"object\":\"chat.completion.chunk\",\"choices\":[],\"usage\":{\"prompt_tokens\":100,\"completion_tokens\":10,\"total_tokens\":110,\"prompt_cache_hit_tokens\":60,\"prompt_cache_miss_tokens\":40}}\n\n",
    "data: [DONE]\n\n"
);
const SSE_FULL_BODY: &str = concat!(
    "data: {\"id\":\"chatcmpl-stream\",\"object\":\"chat.completion.chunk\",\"choices\":[{\"index\":0,\"delta\":{\"content\":\"hel\"}}]}\n\n",
    "data: {\"id\":\"chatcmpl-stream\",\"object\":\"chat.completion.chunk\",\"choices\":[{\"index\":0,\"delta\":{\"content\":\"lo\"}}]}\n\n",
    "data: {\"id\":\"chatcmpl-stream\",\"object\":\"chat.completion.chunk\",\"choices\":[],\"usage\":{\"prompt_tokens\":7,\"completion_tokens\":9,\"total_tokens\":16}}\n\n",
    "data: [DONE]\n\n"
);
const SSE_ERROR_BODY: &str = concat!(
    "data: {\"id\":\"chatcmpl-err\",\"object\":\"chat.completion.chunk\",\"choices\":[{\"index\":0,\"delta\":{\"content\":\"partial\"}}]}\n\n",
    "data: {\"error\":{\"message\":\"stream exploded\",\"type\":\"server_error\"}}\n\n",
    "data: [DONE]\n\n"
);

#[derive(Default)]
struct RecordingSink {
    events: Mutex<Vec<String>>,
}

impl UsageSink for RecordingSink {
    fn emit(&self, event_json: String) {
        self.events.lock().unwrap().push(event_json);
    }
}

impl RecordingSink {
    fn parsed(&self) -> Vec<Value> {
        self.events
            .lock()
            .unwrap()
            .iter()
            .map(|raw| serde_json::from_str(raw).expect("usage event is valid json"))
            .collect()
    }

    fn len(&self) -> usize {
        self.events.lock().unwrap().len()
    }

    async fn wait_for(&self, count: usize, timeout: Duration) -> Vec<Value> {
        let deadline = Instant::now() + timeout;
        loop {
            let events = self.parsed();
            if events.len() >= count {
                return events;
            }
            assert!(
                Instant::now() < deadline,
                "timed out waiting for {count} usage events, got {}",
                events.len()
            );
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    }
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn assert_uuid_v4(event: &Value) {
    let id = event["eventId"].as_str().expect("eventId is a string");
    let parts: Vec<&str> = id.split('-').collect();
    assert_eq!(parts.len(), 5, "uuid shape: {id}");
    assert_eq!(
        parts.iter().map(|p| p.len()).collect::<Vec<_>>(),
        vec![8, 4, 4, 4, 12],
        "uuid shape: {id}"
    );
    assert!(parts[2].starts_with('4'), "uuid version 4: {id}");
    assert!(
        ["8", "9", "a", "b"].contains(&&parts[3][..1]),
        "uuid variant: {id}"
    );
}

fn make_snapshot_with_version(version: u64, targets: Value) -> Arc<Snapshot> {
    let payload = json!({
        "version": version,
        "model": "AGI",
        "targets": targets
    });
    Arc::new(Snapshot::parse(payload.to_string().as_bytes()).expect("test snapshot is valid"))
}

#[allow(clippy::too_many_arguments)]
fn target_json(
    id: u64,
    provider: &str,
    base_url: &str,
    upstream_model: &str,
    effort: &str,
    weight: u64,
    api_key: &str,
    input_price: f64,
    output_price: f64,
    price_version: &str,
) -> Value {
    json!({
        "id": id,
        "providerId": id,
        "providerName": provider,
        "baseUrl": base_url,
        "apiKey": api_key,
        "upstreamModel": upstream_model,
        "effort": effort,
        "weight": weight,
        "enabled": true,
        "inputPricePerM": input_price,
        "outputPricePerM": output_price,
        "currency": "USD",
        "priceVersion": price_version
    })
}

fn single_target_snapshot(upstream: &Upstream) -> Arc<Snapshot> {
    single_target_snapshot_with_effort(upstream, "high")
}

fn single_target_snapshot_with_effort(upstream: &Upstream, effort: &str) -> Arc<Snapshot> {
    let base = format!("http://{}/v1", upstream.addr);
    make_snapshot_with_version(
        1,
        json!([
            target_json(7, "provider-a", &base, "model-a-1", effort, 50, PROVIDER_A_KEY, 0.15, 0.6, "v1")
        ]),
    )
}

fn cache_target_snapshot(
    upstream: &Upstream,
    cache_creation_price: Option<f64>,
    cache_read_price: Option<f64>,
) -> Arc<Snapshot> {
    let base = format!("http://{}/v1", upstream.addr);
    let mut target = target_json(
        7,
        "provider-a",
        &base,
        "model-a-1",
        "high",
        50,
        PROVIDER_A_KEY,
        0.15,
        0.6,
        "v1",
    );
    let object = target.as_object_mut().expect("target json object");
    object.insert(
        "cacheCreationPricePerM".to_owned(),
        json!(cache_creation_price),
    );
    object.insert("cacheReadPricePerM".to_owned(), json!(cache_read_price));
    make_snapshot_with_version(1, json!([target]))
}

struct Recorded {
    method: String,
    path: String,
    query: Option<String>,
    headers: HeaderMap,
    body: Value,
}

struct UpstreamState {
    recorded: Mutex<Vec<Recorded>>,
}

struct Upstream {
    addr: SocketAddr,
    state: Arc<UpstreamState>,
    server: JoinHandle<()>,
}

impl Drop for Upstream {
    fn drop(&mut self) {
        self.server.abort();
    }
}

fn raw_response(status: StatusCode, content_type: &'static str, body: impl Into<String>) -> Response {
    let mut response = Response::new(Body::from(body.into()));
    *response.status_mut() = status;
    response
        .headers_mut()
        .insert("content-type", HeaderValue::from_static(content_type));
    response
}

fn sse_response(marker: &'static str, steps: Vec<(&'static str, u64)>) -> Response {
    let stream = stream::iter(steps).then(|(chunk, delay_ms)| async move {
        if delay_ms > 0 {
            tokio::time::sleep(Duration::from_millis(delay_ms)).await;
        }
        Ok::<Bytes, std::io::Error>(Bytes::from_static(chunk.as_bytes()))
    });
    let mut response = Response::new(Body::from_stream(stream));
    *response.status_mut() = StatusCode::OK;
    response.headers_mut().insert(
        "content-type",
        HeaderValue::from_static("text/event-stream"),
    );
    response
        .headers_mut()
        .insert("x-upstream-marker", HeaderValue::from_static(marker));
    response
}

async fn upstream_handler(State(state): State<Arc<UpstreamState>>, req: Request) -> Response {
    let method = req.method().to_string();
    let path = req.uri().path().to_owned();
    let query = req.uri().query().map(str::to_owned);
    let headers = req.headers().clone();
    let mode = headers
        .get("x-test-mode")
        .and_then(|value| value.to_str().ok())
        .unwrap_or("json")
        .to_owned();
    let body_bytes = axum::body::to_bytes(req.into_body(), 16 * 1024 * 1024)
        .await
        .unwrap_or_default();
    let body: Value = serde_json::from_slice(&body_bytes).unwrap_or(Value::Null);
    state.recorded.lock().unwrap().push(Recorded {
        method,
        path,
        query,
        headers,
        body,
    });
    match mode.as_str() {
        "json" => {
            let mut response = raw_response(StatusCode::OK, "application/json", JSON_RESPONSE_BODY);
            response
                .headers_mut()
                .insert("x-upstream-marker", HeaderValue::from_static("marker-1"));
            response
        }
        "json-cache" => {
            let mut response = raw_response(StatusCode::OK, "application/json", JSON_RESPONSE_CACHE_BODY);
            response
                .headers_mut()
                .insert("x-upstream-marker", HeaderValue::from_static("marker-cache"));
            response
        }
        "json-anthropic" => {
            let mut response = raw_response(
                StatusCode::OK,
                "application/json",
                JSON_RESPONSE_ANTHROPIC_BODY,
            );
            response
                .headers_mut()
                .insert("x-upstream-marker", HeaderValue::from_static("marker-anthropic"));
            response
        }
        "slow" => {
            tokio::time::sleep(Duration::from_millis(500)).await;
            raw_response(StatusCode::OK, "application/json", JSON_RESPONSE_BODY)
        }
        "status500" => {
            let mut response = raw_response(StatusCode::INTERNAL_SERVER_ERROR, "application/json", ERROR_500_BODY);
            response
                .headers_mut()
                .insert("x-upstream-marker", HeaderValue::from_static("marker-500"));
            response
        }
        "sse" => sse_response(
            "marker-sse",
            vec![
                (SSE_CHUNK_1, 0),
                (SSE_CHUNK_2, 20),
                (SSE_CHUNK_USAGE, 20),
                (SSE_CHUNK_DONE, 20),
            ],
        ),
        "sse-cache" => sse_response(
            "marker-sse-cache",
            vec![
                (SSE_CACHE_CHUNK_1, 0),
                (SSE_CACHE_CHUNK_2, 20),
                (SSE_CACHE_CHUNK_USAGE, 20),
                (SSE_CHUNK_DONE, 20),
            ],
        ),
        "sse-delayed" => sse_response(
            "marker-sse",
            vec![
                (SSE_CHUNK_1, 200),
                (SSE_CHUNK_2, 10),
                (SSE_CHUNK_USAGE, 10),
                (SSE_CHUNK_DONE, 10),
            ],
        ),
        "sse-delayed-headers" => {
            tokio::time::sleep(Duration::from_millis(250)).await;
            sse_response(
                "marker-sse-delayed-headers",
                vec![
                    (SSE_CHUNK_1, 0),
                    (SSE_CHUNK_2, 10),
                    (SSE_CHUNK_USAGE, 10),
                    (SSE_CHUNK_DONE, 10),
                ],
            )
        }
        "sse-error" => sse_response(
            "marker-sse-error",
            vec![
                (SSE_ERROR_CHUNK_1, 0),
                (SSE_ERROR_CHUNK_2, 20),
                (SSE_CHUNK_DONE, 20),
            ],
        ),
        "sse-slow" => {
            let first = stream::once(async {
                Ok::<Bytes, std::io::Error>(Bytes::from_static(SSE_CHUNK_1.as_bytes()))
            });
            let rest = stream::unfold(0u64, |state| async move {
                tokio::time::sleep(Duration::from_millis(15)).await;
                Some((
                    Ok::<Bytes, std::io::Error>(Bytes::from_static(SSE_SLOW_CHUNK.as_bytes())),
                    state + 1,
                ))
            });
            let mut response = Response::new(Body::from_stream(first.chain(rest)));
            *response.status_mut() = StatusCode::OK;
            response.headers_mut().insert(
                "content-type",
                HeaderValue::from_static("text/event-stream"),
            );
            response.headers_mut().insert(
                "x-upstream-marker",
                HeaderValue::from_static("marker-slow"),
            );
            response
        }
        "sse-slow-cache" => {
            let first = stream::once(async {
                Ok::<Bytes, std::io::Error>(Bytes::from_static(
                    SSE_SLOW_CACHE_USAGE_CHUNK.as_bytes(),
                ))
            });
            let rest = stream::unfold(0u64, |state| async move {
                tokio::time::sleep(Duration::from_millis(15)).await;
                Some((
                    Ok::<Bytes, std::io::Error>(Bytes::from_static(SSE_SLOW_CHUNK.as_bytes())),
                    state + 1,
                ))
            });
            let mut response = Response::new(Body::from_stream(first.chain(rest)));
            *response.status_mut() = StatusCode::OK;
            response.headers_mut().insert(
                "content-type",
                HeaderValue::from_static("text/event-stream"),
            );
            response.headers_mut().insert(
                "x-upstream-marker",
                HeaderValue::from_static("marker-slow-cache"),
            );
            response
        }
        _ => raw_response(StatusCode::BAD_REQUEST, "application/json", r#"{"error":"unknown mode"}"#),
    }
}

async fn start_upstream() -> Upstream {
    let state = Arc::new(UpstreamState {
        recorded: Mutex::new(Vec::new()),
    });
    let app = Router::new()
        .fallback(upstream_handler)
        .with_state(state.clone());
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let server = tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });
    Upstream {
        addr,
        state,
        server,
    }
}

struct Gateway {
    addr: SocketAddr,
    sink: Arc<RecordingSink>,
    server: JoinHandle<()>,
}

impl Drop for Gateway {
    fn drop(&mut self) {
        self.server.abort();
    }
}

fn test_client() -> reqwest::Client {
    reqwest::Client::builder()
        .no_proxy()
        .connect_timeout(Duration::from_millis(500))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .expect("test http client")
}

async fn spawn_gateway(
    snapshot: Option<Arc<Snapshot>>,
    upstream_timeout: Duration,
    stream_idle_timeout: Duration,
    sink: Arc<dyn UsageSink>,
) -> (SocketAddr, JoinHandle<()>) {
    spawn_gateway_with_routing_window(
        snapshot,
        upstream_timeout,
        stream_idle_timeout,
        sink,
        60_000,
    )
    .await
}

async fn spawn_gateway_with_routing_window(
    snapshot: Option<Arc<Snapshot>>,
    upstream_timeout: Duration,
    stream_idle_timeout: Duration,
    sink: Arc<dyn UsageSink>,
    routing_window_ms: u64,
) -> (SocketAddr, JoinHandle<()>) {
    let store = new_store();
    if let Some(snapshot) = snapshot {
        *store.write().await = Some(snapshot);
    }
    let state = Arc::new(AppState {
        config: store,
        agent_secret: SECRET.to_vec(),
        sink,
        http: test_client(),
        upstream_timeout,
        stream_idle_timeout,
        routing: RoutingState::new(routing_window_ms),
        started: Instant::now(),
    });
    let router = build_router(state);
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let server = tokio::spawn(async move {
        let _ = axum::serve(listener, router).await;
    });
    (addr, server)
}

async fn start_gateway(snapshot: Option<Arc<Snapshot>>, upstream_timeout: Duration) -> Gateway {
    start_gateway_with_timeouts(snapshot, upstream_timeout, upstream_timeout).await
}

async fn start_gateway_with_timeouts(
    snapshot: Option<Arc<Snapshot>>,
    upstream_timeout: Duration,
    stream_idle_timeout: Duration,
) -> Gateway {
    let sink = Arc::new(RecordingSink::default());
    let (addr, server) = spawn_gateway(
        snapshot,
        upstream_timeout,
        stream_idle_timeout,
        sink.clone(),
    )
    .await;
    Gateway {
        addr,
        sink,
        server,
    }
}

async fn start_gateway_with_routing_window(
    snapshot: Option<Arc<Snapshot>>,
    upstream_timeout: Duration,
    routing_window_ms: u64,
) -> Gateway {
    let sink = Arc::new(RecordingSink::default());
    let (addr, server) = spawn_gateway_with_routing_window(
        snapshot,
        upstream_timeout,
        upstream_timeout,
        sink.clone(),
        routing_window_ms,
    )
    .await;
    Gateway {
        addr,
        sink,
        server,
    }
}

fn token(agent_id: &str) -> String {
    sign_agent_token(SECRET, agent_id)
}

async fn post_to(
    gateway: &Gateway,
    path: &str,
    token: Option<&str>,
    body: &[u8],
    headers: &[(&str, &str)],
) -> reqwest::Response {
    let mut builder = test_client()
        .post(format!("http://{}{}", gateway.addr, path))
        .header("content-type", "application/json")
        .body(body.to_vec());
    if let Some(token) = token {
        builder = builder.header("authorization", format!("Bearer {token}"));
    }
    for (name, value) in headers {
        builder = builder.header(*name, *value);
    }
    builder.send().await.expect("gateway request")
}

async fn get_to(gateway: &Gateway, path: &str, token: Option<&str>) -> reqwest::Response {
    let mut builder = test_client().get(format!("http://{}{}", gateway.addr, path));
    if let Some(token) = token {
        builder = builder.header("authorization", format!("Bearer {token}"));
    }
    builder.send().await.expect("gateway request")
}

async fn raw_post_status(gateway: &Gateway, path: &str, token: &str) -> u16 {
    let addr = gateway.addr;
    let path = path.to_owned();
    let token = token.to_owned();
    tokio::task::spawn_blocking(move || {
        use std::io::{Read, Write};
        let body = r#"{"model":"AGI","messages":[]}"#;
        let request = format!(
            "POST {path} HTTP/1.1\r\nHost: gateway\r\nAuthorization: Bearer {token}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.len()
        );
        let mut stream = std::net::TcpStream::connect(addr).expect("raw gateway connection");
        stream
            .set_read_timeout(Some(Duration::from_secs(5)))
            .expect("raw read timeout");
        stream
            .write_all(request.as_bytes())
            .expect("raw request write");
        let mut response = String::new();
        stream.read_to_string(&mut response).expect("raw response read");
        response
            .lines()
            .next()
            .and_then(|line| line.split_whitespace().nth(1))
            .and_then(|code| code.parse::<u16>().ok())
            .expect("raw response status")
    })
    .await
    .expect("raw client task")
}

async fn json_body(response: reqwest::Response) -> Value {
    let bytes = response.bytes().await.expect("response body");
    serde_json::from_slice(&bytes).expect("json response body")
}

fn tamper_signature(token: &str) -> String {
    let (head, signature) = token.split_once('.').expect("token has a dot");
    let mut chars: Vec<char> = signature.chars().collect();
    chars[0] = if chars[0] == 'A' { 'B' } else { 'A' };
    format!("{head}.{}", chars.into_iter().collect::<String>())
}

#[tokio::test]
async fn health_is_public_and_reports_config_state() {
    let gateway = start_gateway(None, Duration::from_secs(5)).await;
    let response = get_to(&gateway, "/health", None).await;
    assert_eq!(response.status(), 200);
    let body = json_body(response).await;
    assert_eq!(body["ok"], true);
    assert_eq!(body["configLoaded"], false);
    assert_eq!(body["configVersion"], 0);
    assert!(body["uptimeMs"].as_u64().is_some());

    let loaded = start_gateway(Some(make_snapshot_with_version(7, json!([]))), Duration::from_secs(5)).await;
    let body = json_body(get_to(&loaded, "/health", None).await).await;
    assert_eq!(body["ok"], true);
    assert_eq!(body["configLoaded"], true);
    assert_eq!(body["configVersion"], 7);
    assert!(body["uptimeMs"].as_u64().is_some());
}

#[tokio::test]
async fn models_requires_valid_token_and_lists_fixed_model() {
    let upstream = start_upstream().await;
    let base = format!("http://{}/v1", upstream.addr);
    let snapshot = make_snapshot_with_version(
        3,
        json!([
            target_json(1, "provider-a", &base, "model-a-1", "high", 50, PROVIDER_A_KEY, 0.15, 0.6, "v1"),
            target_json(2, "provider-b", &base, "model-b-1", "low", 50, PROVIDER_B_KEY, 0.2, 0.8, "v2")
        ]),
    );
    let gateway = start_gateway(Some(snapshot), Duration::from_secs(5)).await;

    let no_auth = get_to(&gateway, "/v1/models", None).await;
    assert_eq!(no_auth.status(), 401);
    assert_eq!(
        json_body(no_auth).await,
        json!({"error": {"message": "invalid api key", "type": "authentication_error"}})
    );

    let bad = get_to(&gateway, "/v1/models", Some("not-a-real-token")).await;
    assert_eq!(bad.status(), 401);

    let wrong_secret = sign_agent_token(b"another-secret", "u0001");
    let bad = get_to(&gateway, "/v1/models", Some(&wrong_secret)).await;
    assert_eq!(bad.status(), 401);

    let valid = token("u0001");
    let tampered = tamper_signature(&valid);
    let bad = get_to(&gateway, "/v1/models", Some(&tampered)).await;
    assert_eq!(bad.status(), 401);

    let ok = get_to(&gateway, "/v1/models", Some(&valid)).await;
    assert_eq!(ok.status(), 200);
    let body = json_body(ok).await;
    assert_eq!(body["object"], "list");
    let data = body["data"].as_array().expect("data list");
    assert_eq!(data.len(), 1);
    assert_eq!(data[0]["id"], "AGI");
    assert_eq!(data[0]["object"], "model");
    assert_eq!(data[0]["owned_by"], "wechat-push");
    assert!(data[0]["created"].as_u64().unwrap() > 1_600_000_000);
    assert_eq!(gateway.sink.len(), 0);

    let unloaded = start_gateway(None, Duration::from_secs(5)).await;
    let ok = get_to(&unloaded, "/v1/models", Some(&valid)).await;
    assert_eq!(ok.status(), 200);
    let body = json_body(ok).await;
    assert_eq!(body["object"], "list");
    assert_eq!(body["data"], json!([]));
    assert_eq!(unloaded.sink.len(), 0);
}

#[tokio::test]
async fn invalid_tokens_get_401_without_usage_events_or_upstream_calls() {
    let upstream = start_upstream().await;
    let gateway = start_gateway(Some(single_target_snapshot(&upstream)), Duration::from_secs(5)).await;
    let body = br#"{"model":"AGI","messages":[{"role":"user","content":"hi"}]}"#;
    let valid = token("u0001");
    let other = token("u0002");
    let other_payload = other
        .strip_prefix("wr_")
        .unwrap()
        .split_once('.')
        .unwrap()
        .0;
    let signature = valid.split_once('.').unwrap().1;
    let with_swapped_payload = format!("wr_{other_payload}.{signature}");
    let cases: Vec<(Option<&str>, Vec<(&str, &str)>, &str)> = vec![
        (None, vec![], "missing authorization"),
        (None, vec![("authorization", "Basic dXNlcjpwYXNz")], "non bearer scheme"),
        (None, vec![("authorization", "Bearer")], "bearer without token"),
        (Some("garbage"), vec![], "garbage token"),
        (Some("wr_onlypayload"), vec![], "missing signature"),
        (Some("xr_dTAwMDE.fcsTNabLohpCXuJK_HYA4Frt_373CVkGNBb7IcFgAo0"), vec![], "bad prefix"),
        (
            Some("wr_dTAwMDE.fcsTNabLohpCXuJK_HYA4Frt_373CVkGNBb7IcFgAo0"),
            vec![],
            "signature from a different secret",
        ),
    ];
    for (token_value, headers, label) in cases {
        let response = post_to(&gateway, "/v1/chat/completions", token_value, body, &headers).await;
        assert_eq!(response.status(), 401, "{label}");
        assert_eq!(
            response.headers().get("content-type").unwrap(),
            "application/json",
            "{label}"
        );
        assert_eq!(
            json_body(response).await,
            json!({"error": {"message": "invalid api key", "type": "authentication_error"}}),
            "{label}"
        );
    }

    let tampered = tamper_signature(&valid);
    let response = post_to(&gateway, "/v1/chat/completions", Some(&tampered), body, &[]).await;
    assert_eq!(response.status(), 401, "tampered signature");
    let wrong_secret = sign_agent_token(b"another-secret", "u0001");
    let response = post_to(&gateway, "/v1/chat/completions", Some(&wrong_secret), body, &[]).await;
    assert_eq!(response.status(), 401, "wrong secret");
    let response = post_to(&gateway, "/v1/chat/completions", Some(with_swapped_payload.as_str()), body, &[]).await;
    assert_eq!(response.status(), 401, "swapped payload");

    assert_eq!(gateway.sink.len(), 0, "401 must not emit usage events");
    assert!(
        upstream.state.recorded.lock().unwrap().is_empty(),
        "401 must not reach upstream"
    );

    let response = post_to(&gateway, "/v1/chat/completions", Some(valid.as_str()), body, &[]).await;
    assert_eq!(response.status(), 200, "valid token");
    let _ = response.bytes().await.unwrap();
    assert_eq!(gateway.sink.len(), 1, "authenticated POST emits exactly one event");
    assert_eq!(upstream.state.recorded.lock().unwrap().len(), 1);
}

#[tokio::test]
async fn unknown_model_returns_404_and_emits_error_event() {
    let upstream = start_upstream().await;
    let base = format!("http://{}/v1", upstream.addr);
    let snapshot = make_snapshot_with_version(
        1,
        json!([
            target_json(1, "provider-a", &base, "model-a-1", "high", 50, PROVIDER_A_KEY, 0.15, 0.6, "v1")
        ]),
    );
    let gateway = start_gateway(Some(snapshot), Duration::from_secs(5)).await;
    let body = br#"{"model":"missing","messages":[{"role":"user","content":"hi"}],"stream":false}"#;
    let response = post_to(&gateway, "/v1/chat/completions", Some(&token("u0001")), body, &[]).await;
    assert_eq!(response.status(), 404);
    assert_eq!(response.headers().get("content-type").unwrap(), "application/json");
    let error = json_body(response).await;
    assert_eq!(error["error"]["message"], "unknown model: missing");
    assert_eq!(error["error"]["type"], "invalid_request_error");

    let events = gateway.sink.wait_for(1, Duration::from_secs(1)).await;
    assert_eq!(events.len(), 1);
    let event = &events[0];
    assert_uuid_v4(event);
    assert_eq!(event["status"], "error");
    assert_eq!(event["error"], "unknown_model");
    assert_eq!(event["httpStatus"], 404);
    assert_eq!(event["modelAlias"], "missing");
    assert_eq!(event["accountId"], "u0001");
    assert_eq!(event["endpoint"], "/v1/chat/completions");
    assert_eq!(event["stream"], false);
    let now = now_ms();
    let ts = event["ts"].as_u64().expect("ts in ms");
    assert!(ts <= now && ts >= now - 60_000, "ts={ts} now={now}");
    for key in [
        "providerName",
        "upstreamModel",
        "targetId",
        "routingBucket",
        "inputPricePerM",
        "outputPricePerM",
        "cacheCreationPricePerM",
        "cacheReadPricePerM",
        "pricePeriod",
        "currency",
        "priceVersion",
        "promptTokens",
        "completionTokens",
        "totalTokens",
        "ttftMs",
    ] {
        assert!(event.get(key).is_some(), "missing key {key}");
        assert!(event[key].is_null(), "{key} must be null for unknown model");
    }
    assert!(event["durationMs"].as_u64().is_some());

    let body = br#"{"model":"agi","messages":[],"stream":true}"#;
    let response = post_to(&gateway, "/v1/chat/completions", Some(&token("u0001")), body, &[]).await;
    assert_eq!(response.status(), 404);
    assert_eq!(json_body(response).await["error"]["message"], "unknown model: agi");
    let events = gateway.sink.wait_for(2, Duration::from_secs(1)).await;
    assert_eq!(events[1]["status"], "error");
    assert_eq!(events[1]["error"], "unknown_model");
    assert_eq!(events[1]["modelAlias"], "agi");
    assert_eq!(events[1]["stream"], true);
    assert_eq!(events[1]["httpStatus"], 404);

    let body = br#"{"model":"off","messages":[],"stream":true}"#;
    let response = post_to(&gateway, "/v1/chat/completions", Some(&token("u0001")), body, &[]).await;
    assert_eq!(response.status(), 404);
    assert_eq!(json_body(response).await["error"]["message"], "unknown model: off");
    let events = gateway.sink.wait_for(3, Duration::from_secs(1)).await;
    assert_eq!(events[2]["status"], "error");
    assert_eq!(events[2]["error"], "unknown_model");
    assert_eq!(events[2]["modelAlias"], "off");
    assert_eq!(events[2]["stream"], true);
    assert_eq!(events[2]["httpStatus"], 404);
    assert!(upstream.state.recorded.lock().unwrap().is_empty());
}

async fn assert_no_enabled_targets_event(gateway: &Gateway, expected_model_alias: &str) {
    let body = serde_json::to_vec(&json!({
        "model": "AGI",
        "stream": true,
        "messages": []
    }))
    .unwrap();
    let response = post_to(
        gateway,
        "/v1/chat/completions",
        Some(&token("u0001")),
        &body,
        &[],
    )
    .await;
    assert_eq!(response.status(), 503);
    let error = json_body(response).await;
    assert_eq!(error["error"]["message"], "no enabled targets");
    assert_eq!(error["error"]["type"], "server_error");
    let events = gateway.sink.wait_for(1, Duration::from_secs(1)).await;
    let event = &events[0];
    assert_uuid_v4(event);
    assert_eq!(event["status"], "error");
    assert_eq!(event["error"], "no_enabled_targets");
    assert_eq!(event["httpStatus"], 503);
    assert_eq!(event["modelAlias"], expected_model_alias);
    assert_eq!(event["stream"], true);
    assert_eq!(event["accountId"], "u0001");
    assert_eq!(event["endpoint"], "/v1/chat/completions");
    for key in [
        "providerName",
        "upstreamModel",
        "targetId",
        "routingBucket",
        "inputPricePerM",
        "outputPricePerM",
        "cacheCreationPricePerM",
        "cacheReadPricePerM",
        "pricePeriod",
        "currency",
        "priceVersion",
        "promptTokens",
        "cacheCreationTokens",
        "cacheReadTokens",
        "completionTokens",
        "totalTokens",
        "ttftMs",
    ] {
        assert!(event.get(key).is_some(), "missing key {key}");
        assert!(event[key].is_null(), "{key} must be null for no enabled targets");
    }
}

#[tokio::test]
async fn model_without_enabled_targets_returns_503_and_emits_error_event() {
    let upstream = start_upstream().await;
    let base = format!("http://{}/v1", upstream.addr);
    let disabled_target = json!({
        "id": 2,
        "providerId": 2,
        "providerName": "provider-a",
        "baseUrl": base,
        "apiKey": PROVIDER_A_KEY,
        "upstreamModel": "model-a-1",
        "effort": "medium",
        "weight": 100,
        "enabled": false,
        "inputPricePerM": 0.15,
        "outputPricePerM": 0.6,
        "currency": "USD",
        "priceVersion": "v1"
    });
    let snapshot = make_snapshot_with_version(
        1,
        json!([
            target_json(1, "provider-a", &base, "model-a-1", "high", 0, PROVIDER_A_KEY, 0.15, 0.6, "v1"),
            disabled_target
        ]),
    );
    let gateway = start_gateway(Some(snapshot), Duration::from_secs(5)).await;
    assert_no_enabled_targets_event(&gateway, "AGI").await;
    assert!(upstream.state.recorded.lock().unwrap().is_empty());

    let empty_gateway = start_gateway(
        Some(make_snapshot_with_version(1, json!([]))),
        Duration::from_secs(5),
    )
    .await;
    assert_no_enabled_targets_event(&empty_gateway, "AGI").await;
    assert!(upstream.state.recorded.lock().unwrap().is_empty());
}

#[tokio::test]
async fn invalid_bodies_return_400_without_usage_events() {
    let upstream = start_upstream().await;
    let gateway = start_gateway(Some(single_target_snapshot(&upstream)), Duration::from_secs(5)).await;
    let token = token("u0001");
    let cases: Vec<(&[u8], &str)> = vec![
        (b"{not json", "request body must be a JSON object"),
        (b"[]", "request body must be a JSON object"),
        (b"\"hello\"", "request body must be a JSON object"),
        (b"123", "request body must be a JSON object"),
        (b"{}", "model must be a string"),
        (br#"{"model":123}"#, "model must be a string"),
        (br#"{"model":null}"#, "model must be a string"),
        (br#"{"model":["default"]}"#, "model must be a string"),
    ];
    for (raw, expected_message) in cases {
        let response = post_to(&gateway, "/v1/chat/completions", Some(&token), raw, &[]).await;
        assert_eq!(response.status(), 400, "body: {}", String::from_utf8_lossy(raw));
        let error = json_body(response).await;
        assert_eq!(error["error"]["type"], "invalid_request_error");
        assert_eq!(error["error"]["message"], expected_message);
    }
    assert_eq!(gateway.sink.len(), 0, "pre-routing 400 must not emit an event");
    assert!(upstream.state.recorded.lock().unwrap().is_empty());
}

#[tokio::test]
async fn config_not_loaded_returns_503_without_usage_event() {
    let gateway = start_gateway(None, Duration::from_secs(5)).await;
    let response = post_to(
        &gateway,
        "/v1/chat/completions",
        Some(&token("u0001")),
        br#"{"model":"AGI","messages":[]}"#,
        &[],
    )
    .await;
    assert_eq!(response.status(), 503);
    let error = json_body(response).await;
    assert_eq!(error["error"]["type"], "server_error");
    assert_eq!(error["error"]["message"], "configuration not loaded");
    assert_eq!(gateway.sink.len(), 0, "config-not-loaded 503 must not emit an event");
}

#[tokio::test]
async fn forwards_request_with_model_and_auth_rewrite_and_passes_response_through() {
    let upstream = start_upstream().await;
    let gateway = start_gateway(Some(single_target_snapshot(&upstream)), Duration::from_secs(5)).await;
    let body = json!({
        "model": "AGI",
        "messages": [{"role": "user", "content": "hello"}],
        "temperature": 0.25,
        "max_tokens": 17,
        "stream": false,
        "reasoning_effort": "low",
        "extra": {"nested": [1, 2, 3], "flag": true}
    });
    let response = post_to(
        &gateway,
        "/v1/chat/completions?api-version=2024-01-01",
        Some(&token("u0001")),
        &serde_json::to_vec(&body).unwrap(),
        &[("x-test-mode", "json"), ("x-custom-business", "keep-me")],
    )
    .await;
    assert_eq!(response.status(), 200);
    assert_eq!(response.headers().get("content-type").unwrap(), "application/json");
    assert_eq!(response.headers().get("x-upstream-marker").unwrap(), "marker-1");
    assert!(response.headers().get("content-length").is_none());
    assert!(response.headers().get("connection").is_none());
    let response_bytes = response.bytes().await.unwrap();
    assert_eq!(response_bytes.as_ref(), JSON_RESPONSE_BODY.as_bytes());

    {
        let recorded = upstream.state.recorded.lock().unwrap();
        assert_eq!(recorded.len(), 1);
        let rec = &recorded[0];
        assert_eq!(rec.method, "POST");
        assert_eq!(rec.path, "/v1/chat/completions");
        assert_eq!(rec.query.as_deref(), Some("api-version=2024-01-01"));
        assert_eq!(
            rec.headers.get("authorization").unwrap().to_str().unwrap(),
            format!("Bearer {PROVIDER_A_KEY}")
        );
        assert_eq!(
            rec.headers.get("host").unwrap().to_str().unwrap(),
            upstream.addr.to_string()
        );
        assert_eq!(rec.headers.get("x-test-mode").unwrap().to_str().unwrap(), "json");
        assert_eq!(
            rec.headers.get("x-custom-business").unwrap().to_str().unwrap(),
            "keep-me"
        );
        assert_eq!(
            rec.headers.get("content-type").unwrap().to_str().unwrap(),
            "application/json"
        );
        assert!(rec.headers.get("accept-encoding").is_none());
        assert!(rec.headers.get("proxy-authorization").is_none());
        assert!(rec.headers.get("keep-alive").is_none());
        let header_text = format!("{:?}", rec.headers);
        assert!(!header_text.contains("wr_"), "agent token leaked upstream");
        assert!(
            !header_text.contains(&token("u0001")),
            "agent token leaked upstream"
        );
        assert_eq!(rec.body["model"], "model-a-1");
        assert_eq!(rec.body["reasoning_effort"], "high");
        assert_eq!(
            rec.body.as_object().unwrap().len(),
            body.as_object().unwrap().len()
        );
        for key in ["messages", "temperature", "max_tokens", "stream", "extra"] {
            assert_eq!(rec.body[key], body[key], "field {key} preserved");
        }
        assert_ne!(rec.body["reasoning_effort"], body["reasoning_effort"]);
        assert_eq!(rec.body["temperature"], 0.25);
        assert_eq!(rec.body["max_tokens"], 17);
        assert_eq!(rec.body["messages"][0]["content"], "hello");
    }

    let events = gateway.sink.wait_for(1, Duration::from_secs(1)).await;
    assert_eq!(events.len(), 1);
    let event = &events[0];
    for key in [
        "eventId",
        "ts",
        "accountId",
        "modelAlias",
        "providerName",
        "upstreamModel",
        "targetId",
        "routingBucket",
        "status",
        "httpStatus",
        "promptTokens",
        "cacheCreationTokens",
        "cacheReadTokens",
        "completionTokens",
        "totalTokens",
        "inputPricePerM",
        "outputPricePerM",
        "cacheCreationPricePerM",
        "cacheReadPricePerM",
        "pricePeriod",
        "currency",
        "priceVersion",
        "durationMs",
        "ttftMs",
        "error",
        "endpoint",
        "stream",
    ] {
        assert!(event.get(key).is_some(), "event missing key {key}");
    }
    assert_uuid_v4(event);
    assert_eq!(event["status"], "ok");
    assert_eq!(event["error"], Value::Null);
    assert_eq!(event["httpStatus"], 200);
    assert_eq!(event["accountId"], "u0001");
    assert_eq!(event["modelAlias"], "AGI");
    assert_eq!(event["providerName"], "provider-a");
    assert_eq!(event["upstreamModel"], "model-a-1");
    assert_eq!(event["targetId"], 7);
    let routing_bucket = event["routingBucket"].as_u64().expect("routingBucket");
    assert!(
        routing_bucket < 50,
        "routing bucket {routing_bucket} out of total weight 50"
    );
    assert_eq!(event["inputPricePerM"], 0.15);
    assert_eq!(event["outputPricePerM"], 0.6);
    assert!(event["cacheCreationPricePerM"].is_null());
    assert!(event["cacheReadPricePerM"].is_null());
    assert_eq!(event["pricePeriod"], "off_peak");
    assert_eq!(event["currency"], "USD");
    assert_eq!(event["priceVersion"], "v1");
    assert_eq!(event["promptTokens"], 12);
    assert!(event["cacheCreationTokens"].is_null());
    assert!(event["cacheReadTokens"].is_null());
    assert_eq!(event["completionTokens"], 34);
    assert_eq!(event["totalTokens"], 46);
    assert_eq!(event["stream"], false);
    assert_eq!(event["endpoint"], "/v1/chat/completions");
    let duration = event["durationMs"].as_u64().expect("durationMs");
    let ttft = event["ttftMs"].as_u64().expect("ttftMs");
    assert!(ttft <= duration);
    let now = now_ms();
    let ts = event["ts"].as_u64().expect("ts");
    assert!(ts <= now && ts >= now - 60_000);
}

#[tokio::test]
async fn openai_cached_usage_emits_cache_tokens_and_prices() {
    let upstream = start_upstream().await;
    let snapshot = cache_target_snapshot(&upstream, Some(0.2), Some(0.03));
    let gateway = start_gateway(Some(snapshot), Duration::from_secs(5)).await;
    let response = post_to(
        &gateway,
        "/v1/chat/completions",
        Some(&token("u0001")),
        br#"{"model":"AGI","messages":[]}"#,
        &[("x-test-mode", "json-cache")],
    )
    .await;
    assert_eq!(response.status(), 200);
    assert_eq!(response.headers().get("x-upstream-marker").unwrap(), "marker-cache");
    let bytes = response.bytes().await.unwrap();
    assert_eq!(bytes.as_ref(), JSON_RESPONSE_CACHE_BODY.as_bytes());

    let events = gateway.sink.wait_for(1, Duration::from_secs(1)).await;
    assert_eq!(events.len(), 1);
    let event = &events[0];
    assert_eq!(event["status"], "ok");
    assert_eq!(event["stream"], false);
    assert_eq!(event["targetId"], 7);
    assert_eq!(event["promptTokens"], 100);
    assert_eq!(event["cacheCreationTokens"], 10);
    assert_eq!(event["cacheReadTokens"], 60);
    assert_eq!(event["completionTokens"], 20);
    assert_eq!(event["totalTokens"], 120);
    assert_eq!(event["inputPricePerM"], 0.15);
    assert_eq!(event["outputPricePerM"], 0.6);
    assert_eq!(event["cacheCreationPricePerM"], 0.2);
    assert_eq!(event["cacheReadPricePerM"], 0.03);
    assert_eq!(event["pricePeriod"], "off_peak");
    assert_eq!(event["currency"], "USD");
    assert_eq!(event["error"], Value::Null);
}

fn priced_target_json(upstream: &Upstream, schedule: Option<Value>) -> Value {
    let base = format!("http://{}/v1", upstream.addr);
    let mut target = target_json(
        7,
        "provider-a",
        &base,
        "model-a-1",
        "high",
        50,
        PROVIDER_A_KEY,
        0.15,
        0.6,
        "v1",
    );
    let object = target.as_object_mut().expect("target json object");
    object.insert("cacheCreationPricePerM".to_owned(), json!(0.2));
    object.insert("cacheReadPricePerM".to_owned(), json!(0.03));
    object.insert("peakInputPricePerM".to_owned(), json!(2.0));
    object.insert("peakOutputPricePerM".to_owned(), json!(8.0));
    object.insert("peakCacheCreationPricePerM".to_owned(), json!(null));
    object.insert("peakCacheReadPricePerM".to_owned(), json!(0.04));
    if let Some(schedule) = schedule {
        object.insert("peakSchedule".to_owned(), schedule);
    }
    target
}

#[tokio::test]
async fn peak_schedule_emits_peak_prices_and_price_period() {
    let upstream = start_upstream().await;
    let schedule = json!({
        "utcOffsetMinutes": 0,
        "weekdays": [0, 1, 2, 3, 4, 5, 6],
        "windows": [{"start": "00:00", "end": "24:00"}]
    });
    let snapshot = make_snapshot_with_version(
        1,
        json!([priced_target_json(&upstream, Some(schedule))]),
    );
    let gateway = start_gateway(Some(snapshot), Duration::from_secs(5)).await;
    let response = post_to(
        &gateway,
        "/v1/chat/completions",
        Some(&token("u0001")),
        br#"{"model":"AGI","messages":[]}"#,
        &[],
    )
    .await;
    assert_eq!(response.status(), 200);
    let _ = response.bytes().await.unwrap();

    let events = gateway.sink.wait_for(1, Duration::from_secs(1)).await;
    assert_eq!(events.len(), 1);
    let event = &events[0];
    assert_eq!(event["status"], "ok");
    assert_eq!(event["pricePeriod"], "peak");
    assert_eq!(event["inputPricePerM"], 2.0);
    assert_eq!(event["outputPricePerM"], 8.0);
    assert_eq!(event["cacheCreationPricePerM"], 0.2);
    assert_eq!(event["cacheReadPricePerM"], 0.04);
    assert_eq!(event["currency"], "USD");
    assert_eq!(event["priceVersion"], "v1");
}

#[tokio::test]
async fn holiday_schedule_emits_off_peak_prices_and_price_period() {
    let upstream = start_upstream().await;
    let now = now_ms();
    let holidays = vec![
        local_date_string(now.saturating_sub(86_400_000), 0),
        local_date_string(now, 0),
        local_date_string(now.saturating_add(86_400_000), 0),
    ];
    let schedule = json!({
        "utcOffsetMinutes": 0,
        "weekdays": [0, 1, 2, 3, 4, 5, 6],
        "windows": [{"start": "00:00", "end": "24:00"}],
        "holidays": holidays
    });
    let snapshot = make_snapshot_with_version(
        1,
        json!([priced_target_json(&upstream, Some(schedule))]),
    );
    let gateway = start_gateway(Some(snapshot), Duration::from_secs(5)).await;
    let response = post_to(
        &gateway,
        "/v1/chat/completions",
        Some(&token("u0001")),
        br#"{"model":"AGI","messages":[]}"#,
        &[],
    )
    .await;
    assert_eq!(response.status(), 200);
    let _ = response.bytes().await.unwrap();

    let events = gateway.sink.wait_for(1, Duration::from_secs(1)).await;
    assert_eq!(events.len(), 1);
    let event = &events[0];
    assert_eq!(event["status"], "ok");
    assert_eq!(event["pricePeriod"], "off_peak");
    assert_eq!(event["inputPricePerM"], 0.15);
    assert_eq!(event["outputPricePerM"], 0.6);
    assert_eq!(event["cacheCreationPricePerM"], 0.2);
    assert_eq!(event["cacheReadPricePerM"], 0.03);
    assert_eq!(event["currency"], "USD");
    assert_eq!(event["priceVersion"], "v1");
}

#[tokio::test]
async fn target_without_peak_schedule_stays_off_peak_with_base_prices() {
    let upstream = start_upstream().await;
    let snapshot = make_snapshot_with_version(
        1,
        json!([priced_target_json(&upstream, None)]),
    );
    let gateway = start_gateway(Some(snapshot), Duration::from_secs(5)).await;
    let response = post_to(
        &gateway,
        "/v1/chat/completions",
        Some(&token("u0001")),
        br#"{"model":"AGI","messages":[]}"#,
        &[],
    )
    .await;
    assert_eq!(response.status(), 200);
    let _ = response.bytes().await.unwrap();

    let events = gateway.sink.wait_for(1, Duration::from_secs(1)).await;
    assert_eq!(events.len(), 1);
    let event = &events[0];
    assert_eq!(event["status"], "ok");
    assert_eq!(event["pricePeriod"], "off_peak");
    assert_eq!(event["inputPricePerM"], 0.15);
    assert_eq!(event["outputPricePerM"], 0.6);
    assert_eq!(event["cacheCreationPricePerM"], 0.2);
    assert_eq!(event["cacheReadPricePerM"], 0.03);
}

#[tokio::test]
async fn anthropic_cache_usage_emits_cache_tokens_and_prices() {
    let upstream = start_upstream().await;
    let snapshot = cache_target_snapshot(&upstream, Some(0.2), Some(0.03));
    let gateway = start_gateway(Some(snapshot), Duration::from_secs(5)).await;
    let response = post_to(
        &gateway,
        "/v1/chat/completions",
        Some(&token("u0001")),
        br#"{"model":"AGI","messages":[]}"#,
        &[("x-test-mode", "json-anthropic")],
    )
    .await;
    assert_eq!(response.status(), 200);
    assert_eq!(
        response.headers().get("x-upstream-marker").unwrap(),
        "marker-anthropic"
    );
    let bytes = response.bytes().await.unwrap();
    assert_eq!(bytes.as_ref(), JSON_RESPONSE_ANTHROPIC_BODY.as_bytes());

    let events = gateway.sink.wait_for(1, Duration::from_secs(1)).await;
    assert_eq!(events.len(), 1);
    let event = &events[0];
    assert_eq!(event["status"], "ok");
    assert_eq!(event["stream"], false);
    assert_eq!(event["promptTokens"], 310);
    assert_eq!(event["cacheCreationTokens"], 100);
    assert_eq!(event["cacheReadTokens"], 200);
    assert_eq!(event["completionTokens"], 50);
    assert_eq!(event["totalTokens"], 360);
    assert_eq!(event["cacheCreationPricePerM"], 0.2);
    assert_eq!(event["cacheReadPricePerM"], 0.03);
}

#[tokio::test]
async fn sse_deepseek_cache_usage_is_parsed_and_emitted() {
    let upstream = start_upstream().await;
    let snapshot = cache_target_snapshot(&upstream, Some(0.2), Some(0.03));
    let gateway = start_gateway(Some(snapshot), Duration::from_secs(5)).await;
    let response = post_to(
        &gateway,
        "/v1/chat/completions",
        Some(&token("u0002")),
        br#"{"model":"AGI","stream":true,"messages":[]}"#,
        &[("x-test-mode", "sse-cache")],
    )
    .await;
    assert_eq!(response.status(), 200);
    assert_eq!(response.headers().get("content-type").unwrap(), "text/event-stream");
    assert_eq!(
        response.headers().get("x-upstream-marker").unwrap(),
        "marker-sse-cache"
    );
    let bytes = response.bytes().await.unwrap();
    assert_eq!(bytes.as_ref(), SSE_CACHE_FULL_BODY.as_bytes());

    let events = gateway.sink.wait_for(1, Duration::from_secs(1)).await;
    assert_eq!(events.len(), 1);
    let event = &events[0];
    assert_eq!(event["status"], "ok");
    assert_eq!(event["stream"], true);
    assert_eq!(event["accountId"], "u0002");
    assert_eq!(event["targetId"], 7);
    assert_eq!(event["promptTokens"], 100);
    assert!(event["cacheCreationTokens"].is_null());
    assert_eq!(event["cacheReadTokens"], 60);
    assert_eq!(event["completionTokens"], 10);
    assert_eq!(event["totalTokens"], 110);
    assert_eq!(event["cacheCreationPricePerM"], 0.2);
    assert_eq!(event["cacheReadPricePerM"], 0.03);
    assert_eq!(event["error"], Value::Null);
    assert!(event["ttftMs"].as_u64().is_some());
    assert!(event["durationMs"].as_u64().is_some());
}

#[tokio::test]
async fn cache_tokens_without_configured_cache_prices_keep_prices_null() {
    let upstream = start_upstream().await;
    let snapshot = cache_target_snapshot(&upstream, None, None);
    let gateway = start_gateway(Some(snapshot), Duration::from_secs(5)).await;
    let response = post_to(
        &gateway,
        "/v1/chat/completions",
        Some(&token("u0001")),
        br#"{"model":"AGI","messages":[]}"#,
        &[("x-test-mode", "json-cache")],
    )
    .await;
    assert_eq!(response.status(), 200);
    let _ = response.bytes().await.unwrap();

    let events = gateway.sink.wait_for(1, Duration::from_secs(1)).await;
    let event = &events[0];
    assert_eq!(event["promptTokens"], 100);
    assert_eq!(event["cacheCreationTokens"], 10);
    assert_eq!(event["cacheReadTokens"], 60);
    assert_eq!(event["completionTokens"], 20);
    assert_eq!(event["totalTokens"], 120);
    assert_eq!(event["inputPricePerM"], 0.15);
    assert_eq!(event["outputPricePerM"], 0.6);
    assert!(event["cacheCreationPricePerM"].is_null());
    assert!(event["cacheReadPricePerM"].is_null());
}

#[tokio::test]
async fn cancelled_cache_stream_clears_cache_tokens_but_keeps_prices() {
    let upstream = start_upstream().await;
    let snapshot = cache_target_snapshot(&upstream, Some(0.2), Some(0.03));
    let gateway = start_gateway(Some(snapshot), Duration::from_secs(5)).await;
    let mut response = post_to(
        &gateway,
        "/v1/chat/completions",
        Some(&token("u0001")),
        br#"{"model":"AGI","stream":true,"messages":[]}"#,
        &[("x-test-mode", "sse-slow-cache")],
    )
    .await;
    assert_eq!(response.status(), 200);
    let first = response.chunk().await.unwrap().expect("first upstream chunk");
    assert!(!first.is_empty());
    assert!(String::from_utf8_lossy(&first).contains("prompt_cache_hit_tokens"));
    drop(response);

    let events = gateway.sink.wait_for(1, Duration::from_secs(5)).await;
    assert_eq!(events.len(), 1);
    let event = &events[0];
    assert_eq!(event["status"], "cancelled");
    assert_eq!(event["error"], "client_disconnected");
    assert_eq!(event["httpStatus"], 200);
    assert_eq!(event["stream"], true);
    assert_eq!(event["targetId"], 7);
    for key in [
        "promptTokens",
        "cacheCreationTokens",
        "cacheReadTokens",
        "completionTokens",
        "totalTokens",
    ] {
        assert!(event[key].is_null(), "{key} must be null on cancelled");
    }
    assert_eq!(event["cacheCreationPricePerM"], 0.2);
    assert_eq!(event["cacheReadPricePerM"], 0.03);
}

#[tokio::test]
async fn unmatched_and_error_events_do_not_leak_cache_tokens() {
    let upstream = start_upstream().await;
    let snapshot = cache_target_snapshot(&upstream, Some(0.2), Some(0.03));
    let gateway = start_gateway(Some(snapshot), Duration::from_secs(5)).await;

    let response = post_to(
        &gateway,
        "/v1/chat/completions",
        Some(&token("u0001")),
        br#"{"model":"missing","messages":[]}"#,
        &[],
    )
    .await;
    assert_eq!(response.status(), 404);

    let response = post_to(
        &gateway,
        "/v1/chat/completions",
        Some(&token("u0001")),
        br#"{"model":"AGI","messages":[]}"#,
        &[("x-test-mode", "status500")],
    )
    .await;
    assert_eq!(response.status(), 500);

    let events = gateway.sink.wait_for(2, Duration::from_secs(1)).await;
    assert_eq!(events.len(), 2);
    let unmatched = &events[0];
    assert_eq!(unmatched["status"], "error");
    assert_eq!(unmatched["error"], "unknown_model");
    assert_eq!(unmatched["modelAlias"], "missing");
    for key in [
        "cacheCreationTokens",
        "cacheReadTokens",
        "cacheCreationPricePerM",
        "cacheReadPricePerM",
    ] {
        assert!(unmatched[key].is_null(), "{key} must be null for unknown model");
    }
    let upstream_error = &events[1];
    assert_eq!(upstream_error["status"], "error");
    assert_eq!(upstream_error["error"], "upstream_http_500");
    assert_eq!(upstream_error["targetId"], 7);
    for key in [
        "promptTokens",
        "cacheCreationTokens",
        "cacheReadTokens",
        "completionTokens",
        "totalTokens",
    ] {
        assert!(upstream_error[key].is_null(), "{key} must be null for upstream error");
    }
    assert_eq!(upstream_error["cacheCreationPricePerM"], 0.2);
    assert_eq!(upstream_error["cacheReadPricePerM"], 0.03);
}

#[tokio::test]
async fn routing_is_shared_within_window_across_agents() {
    let upstream = start_upstream().await;
    let base_a = format!("http://{}/a/v1", upstream.addr);
    let base_b = format!("http://{}/b/v1", upstream.addr);
    let base_c = format!("http://{}/c/v1", upstream.addr);
    let snapshot = make_snapshot_with_version(
        1,
        json!([
            target_json(1, "provider-a", &base_a, "model-a-1", "high", 30, PROVIDER_A_KEY, 0.15, 0.6, "v1"),
            target_json(2, "provider-b", &base_b, "model-b-1", "low", 70, PROVIDER_B_KEY, 0.2, 0.8, "v2"),
            {"id": 3, "providerId": 3, "providerName": "provider-c", "baseUrl": base_c, "apiKey": "sk-test-provider-c", "upstreamModel": "model-c-1", "effort": "medium", "weight": 1000000, "enabled": false, "inputPricePerM": null, "outputPricePerM": null, "currency": "USD", "priceVersion": "v3"}
        ]),
    );
    let gateway = start_gateway(Some(snapshot), Duration::from_secs(5)).await;
    let cases = [
        "u0001",
        "agent-1",
        "u0004",
        "acct:7",
        "测试用户",
        "u0001",
        "agent-1",
    ];
    let mut window_target: Option<u64> = None;
    let mut window_bucket: Option<u64> = None;
    for (round, agent) in cases.iter().enumerate() {
        let before = gateway.sink.len();
        let recorded_before = upstream.state.recorded.lock().unwrap().len();
        let response = post_to(
            &gateway,
            "/v1/chat/completions",
            Some(&token(agent)),
            br#"{"model":"AGI","messages":[]}"#,
            &[],
        )
        .await;
        assert_eq!(response.status(), 200, "agent {agent} round {round}");
        let _ = response.bytes().await.unwrap();
        let events = gateway.sink.wait_for(before + 1, Duration::from_secs(1)).await;
        let event = &events[before];
        let bucket = event["routingBucket"].as_u64().expect("routingBucket");
        assert!(bucket < 100, "bucket {bucket} out of total weight 100");
        let target_id = event["targetId"].as_u64().expect("targetId");
        assert!(
            target_id == 1 || target_id == 2,
            "disabled target must not be selected: {target_id}"
        );
        if target_id == 1 {
            assert!(bucket < 30, "target 1 must map to bucket < 30, got {bucket}");
        } else {
            assert!(bucket >= 30, "target 2 must map to bucket >= 30, got {bucket}");
        }
        match window_target {
            None => {
                window_target = Some(target_id);
                window_bucket = Some(bucket);
            }
            Some(id) => {
                assert_eq!(
                    target_id, id,
                    "same window must keep target across agents and rounds"
                );
                assert_eq!(Some(bucket), window_bucket, "same window keeps bucket");
            }
        }
        assert_eq!(event["accountId"], *agent);
        assert_eq!(event["modelAlias"], "AGI");
        let recorded = upstream.state.recorded.lock().unwrap();
        assert_eq!(recorded.len(), recorded_before + 1);
        let rec = &recorded[recorded_before];
        if target_id == 1 {
            assert_eq!(event["providerName"], "provider-a");
            assert_eq!(event["upstreamModel"], "model-a-1");
            assert_eq!(event["inputPricePerM"], 0.15);
            assert_eq!(event["outputPricePerM"], 0.6);
            assert_eq!(event["priceVersion"], "v1");
            assert_eq!(rec.path, "/a/v1/chat/completions");
            assert_eq!(rec.body["model"], "model-a-1");
            assert_eq!(rec.body["reasoning_effort"], "high");
            assert_eq!(
                rec.headers.get("authorization").unwrap().to_str().unwrap(),
                format!("Bearer {PROVIDER_A_KEY}")
            );
        } else {
            assert_eq!(event["providerName"], "provider-b");
            assert_eq!(event["upstreamModel"], "model-b-1");
            assert_eq!(event["inputPricePerM"], 0.2);
            assert_eq!(event["outputPricePerM"], 0.8);
            assert_eq!(event["priceVersion"], "v2");
            assert_eq!(rec.path, "/b/v1/chat/completions");
            assert_eq!(rec.body["model"], "model-b-1");
            assert_eq!(rec.body["reasoning_effort"], "low");
            assert_eq!(
                rec.headers.get("authorization").unwrap().to_str().unwrap(),
                format!("Bearer {PROVIDER_B_KEY}")
            );
        }
        let header_text = format!("{:?}", rec.headers);
        assert!(!header_text.contains("wr_"));
        drop(recorded);
    }
    assert!(!upstream
        .state
        .recorded
        .lock()
        .unwrap()
        .iter()
        .any(|rec| rec.path.starts_with("/c/")));
}

#[tokio::test]
async fn routing_redraws_each_window_with_configured_weights_for_same_agent() {
    let upstream = start_upstream().await;
    let base_a = format!("http://{}/a/v1", upstream.addr);
    let base_b = format!("http://{}/b/v1", upstream.addr);
    let snapshot = make_snapshot_with_version(
        1,
        json!([
            target_json(1, "provider-a", &base_a, "model-a-1", "high", 30, PROVIDER_A_KEY, 0.15, 0.6, "v1"),
            target_json(2, "provider-b", &base_b, "model-b-1", "low", 70, PROVIDER_B_KEY, 0.2, 0.8, "v2")
        ]),
    );
    let gateway = start_gateway_with_routing_window(Some(snapshot), Duration::from_secs(5), 25).await;
    let agent = "u0001";
    let rounds = 120usize;
    let mut first = 0usize;
    let mut seen = [false; 3];
    for round in 0..rounds {
        let before = gateway.sink.len();
        let recorded_before = upstream.state.recorded.lock().unwrap().len();
        let response = post_to(
            &gateway,
            "/v1/chat/completions",
            Some(&token(agent)),
            br#"{"model":"AGI","messages":[]}"#,
            &[],
        )
        .await;
        assert_eq!(response.status(), 200, "round {round}");
        let _ = response.bytes().await.unwrap();
        let events = gateway.sink.wait_for(before + 1, Duration::from_secs(1)).await;
        let event = &events[before];
        let bucket = event["routingBucket"].as_u64().expect("routingBucket");
        assert!(bucket < 100, "bucket {bucket} out of total weight 100");
        let target_id = event["targetId"].as_u64().expect("targetId");
        assert!(target_id == 1 || target_id == 2, "target {target_id}");
        if target_id == 1 {
            assert!(bucket < 30, "target 1 bucket {bucket}");
            first += 1;
        } else {
            assert!(bucket >= 30, "target 2 bucket {bucket}");
        }
        seen[target_id as usize] = true;
        assert_eq!(event["accountId"], agent);
        assert_eq!(event["modelAlias"], "AGI");
        {
            let recorded = upstream.state.recorded.lock().unwrap();
            assert_eq!(recorded.len(), recorded_before + 1);
            let rec = &recorded[recorded_before];
            if target_id == 1 {
                assert_eq!(event["providerName"], "provider-a");
                assert_eq!(event["upstreamModel"], "model-a-1");
                assert_eq!(rec.path, "/a/v1/chat/completions");
                assert_eq!(rec.body["model"], "model-a-1");
                assert_eq!(rec.body["reasoning_effort"], "high");
                assert_eq!(
                    rec.headers.get("authorization").unwrap().to_str().unwrap(),
                    format!("Bearer {PROVIDER_A_KEY}")
                );
            } else {
                assert_eq!(event["providerName"], "provider-b");
                assert_eq!(event["upstreamModel"], "model-b-1");
                assert_eq!(rec.path, "/b/v1/chat/completions");
                assert_eq!(rec.body["model"], "model-b-1");
                assert_eq!(rec.body["reasoning_effort"], "low");
                assert_eq!(
                    rec.headers.get("authorization").unwrap().to_str().unwrap(),
                    format!("Bearer {PROVIDER_B_KEY}")
                );
            }
            let header_text = format!("{:?}", rec.headers);
            assert!(!header_text.contains("wr_"), "agent token leaked upstream");
        }
        tokio::time::sleep(Duration::from_millis(28)).await;
    }
    assert!(seen[1] && seen[2], "both targets should appear across windows");
    let ratio = first as f64 / rounds as f64;
    assert!(
        (0.10..=0.50).contains(&ratio),
        "weighted ratio should stay near 0.30, got {ratio}"
    );
}

#[tokio::test]
async fn same_provider_same_model_targets_mix_effort_across_windows() {
    let upstream = start_upstream().await;
    let base = format!("http://{}/v1", upstream.addr);
    let snapshot = make_snapshot_with_version(
        1,
        json!([
            target_json(1, "provider-a", &base, "model-a-1", "low", 30, PROVIDER_A_KEY, 0.15, 0.6, "v1"),
            target_json(2, "provider-a", &base, "model-a-1", "high", 70, PROVIDER_A_KEY, 0.15, 0.6, "v1")
        ]),
    );
    let gateway = start_gateway_with_routing_window(Some(snapshot), Duration::from_secs(5), 25).await;
    let agent = "effort-agent-0";
    let rounds = 120usize;
    let mut low_count = 0usize;
    let mut seen = [false; 3];
    for round in 0..rounds {
        let before = gateway.sink.len();
        let recorded_before = upstream.state.recorded.lock().unwrap().len();
        let response = post_to(
            &gateway,
            "/v1/chat/completions",
            Some(&token(agent)),
            br#"{"model":"AGI","messages":[]}"#,
            &[],
        )
        .await;
        assert_eq!(response.status(), 200, "round {round}");
        let _ = response.bytes().await.unwrap();
        let events = gateway.sink.wait_for(before + 1, Duration::from_secs(1)).await;
        let event = &events[before];
        let bucket = event["routingBucket"].as_u64().expect("routingBucket");
        assert!(bucket < 100, "bucket {bucket} out of total weight 100");
        let target_id = event["targetId"].as_u64().expect("targetId");
        assert!(target_id == 1 || target_id == 2, "target {target_id}");
        let expected_effort = if target_id == 1 { "low" } else { "high" };
        if target_id == 1 {
            assert!(bucket < 30, "target 1 bucket {bucket}");
            low_count += 1;
        } else {
            assert!(bucket >= 30, "target 2 bucket {bucket}");
        }
        seen[target_id as usize] = true;
        assert_eq!(event["providerName"], "provider-a");
        assert_eq!(event["upstreamModel"], "model-a-1");
        assert_eq!(event["modelAlias"], "AGI");
        assert_eq!(event["accountId"], agent);
        {
            let recorded = upstream.state.recorded.lock().unwrap();
            assert_eq!(recorded.len(), recorded_before + 1);
            let rec = &recorded[recorded_before];
            assert_eq!(rec.path, "/v1/chat/completions");
            assert_eq!(rec.body["model"], "model-a-1");
            assert_eq!(
                rec.body["reasoning_effort"], expected_effort,
                "reasoning effort for target {target_id}"
            );
            assert_eq!(
                rec.headers.get("authorization").unwrap().to_str().unwrap(),
                format!("Bearer {PROVIDER_A_KEY}")
            );
            let header_text = format!("{:?}", rec.headers);
            assert!(!header_text.contains("wr_"), "agent token leaked upstream");
        }
        tokio::time::sleep(Duration::from_millis(28)).await;
    }
    assert!(seen[1] && seen[2], "both effort targets should appear across windows");
    let ratio = low_count as f64 / rounds as f64;
    assert!(
        (0.10..=0.50).contains(&ratio),
        "weighted ratio should stay near 0.30, got {ratio}"
    );
}

#[tokio::test]
async fn target_effort_overrides_caller_reasoning_effort_for_every_level() {
    for effort in ["minimal", "low", "medium", "high", "xhigh", "max"] {
        let upstream = start_upstream().await;
        let gateway = start_gateway(
            Some(single_target_snapshot_with_effort(&upstream, effort)),
            Duration::from_secs(5),
        )
        .await;
        let body = json!({
            "model": "AGI",
            "messages": [{"role": "user", "content": "hi"}],
            "reasoning_effort": "low",
            "temperature": 0.2
        });
        let response = post_to(
            &gateway,
            "/v1/chat/completions",
            Some(&token("u0001")),
            &serde_json::to_vec(&body).unwrap(),
            &[],
        )
        .await;
        assert_eq!(response.status(), 200, "effort {effort}");
        let _ = response.bytes().await.unwrap();
        {
            let recorded = upstream.state.recorded.lock().unwrap();
            assert_eq!(recorded.len(), 1, "effort {effort}");
            let rec = &recorded[0];
            assert_eq!(rec.body["model"], "model-a-1", "effort {effort}");
            assert_eq!(rec.body["reasoning_effort"], effort, "effort {effort}");
            assert_eq!(
                rec.body.as_object().unwrap().len(),
                body.as_object().unwrap().len(),
                "effort {effort}"
            );
            assert_eq!(rec.body["messages"], body["messages"], "effort {effort}");
            assert_eq!(rec.body["temperature"], 0.2, "effort {effort}");
            assert_eq!(
                rec.headers.get("authorization").unwrap().to_str().unwrap(),
                format!("Bearer {PROVIDER_A_KEY}")
            );
        }
        let events = gateway.sink.wait_for(1, Duration::from_secs(1)).await;
        assert_eq!(events[0]["status"], "ok", "effort {effort}");
        assert_eq!(events[0]["modelAlias"], "AGI", "effort {effort}");
        assert_eq!(events[0]["targetId"], 7, "effort {effort}");
    }
}

#[tokio::test]
async fn target_effort_off_removes_reasoning_effort_from_upstream_request() {
    let upstream = start_upstream().await;
    let gateway = start_gateway(
        Some(single_target_snapshot_with_effort(&upstream, "off")),
        Duration::from_secs(5),
    )
    .await;
    let body = json!({
        "model": "AGI",
        "messages": [{"role": "user", "content": "hi"}],
        "reasoning_effort": "high",
        "temperature": 0.2,
        "extra": {"nested": [1, 2, 3]}
    });
    let response = post_to(
        &gateway,
        "/v1/chat/completions",
        Some(&token("u0001")),
        &serde_json::to_vec(&body).unwrap(),
        &[],
    )
    .await;
    assert_eq!(response.status(), 200);
    let _ = response.bytes().await.unwrap();
    {
        let recorded = upstream.state.recorded.lock().unwrap();
        assert_eq!(recorded.len(), 1);
        let rec = &recorded[0];
        assert_eq!(rec.body["model"], "model-a-1");
        assert!(rec.body.get("reasoning_effort").is_none());
        assert_eq!(
            rec.body.as_object().unwrap().len(),
            body.as_object().unwrap().len() - 1
        );
        for key in ["messages", "temperature", "extra"] {
            assert_eq!(rec.body[key], body[key], "field {key} preserved");
        }
        assert_eq!(
            rec.headers.get("authorization").unwrap().to_str().unwrap(),
            format!("Bearer {PROVIDER_A_KEY}")
        );
        let header_text = format!("{:?}", rec.headers);
        assert!(!header_text.contains("wr_"), "agent token leaked upstream");
    }
    let events = gateway.sink.wait_for(1, Duration::from_secs(1)).await;
    assert_eq!(events[0]["status"], "ok");
    assert_eq!(events[0]["modelAlias"], "AGI");
    assert_eq!(events[0]["targetId"], 7);
}

#[tokio::test]
async fn streams_sse_chunks_without_buffering_and_parses_usage() {
    let upstream = start_upstream().await;
    let gateway = start_gateway(Some(single_target_snapshot(&upstream)), Duration::from_secs(5)).await;
    let body = json!({"model": "AGI", "stream": true, "messages": [{"role": "user", "content": "stream"}]});
    let mut response = post_to(
        &gateway,
        "/v1/chat/completions",
        Some(&token("u0002")),
        &serde_json::to_vec(&body).unwrap(),
        &[("x-test-mode", "sse")],
    )
    .await;
    assert_eq!(response.status(), 200);
    assert_eq!(response.headers().get("content-type").unwrap(), "text/event-stream");
    assert_eq!(response.headers().get("x-upstream-marker").unwrap(), "marker-sse");
    assert!(response.headers().get("content-length").is_none());
    assert!(response.headers().get("connection").is_none());

    let mut received: Vec<u8> = Vec::new();
    let mut chunk_count = 0usize;
    let mut first_chunk_len = 0usize;
    while let Some(chunk) = response.chunk().await.unwrap() {
        if chunk_count == 0 {
            first_chunk_len = chunk.len();
        }
        chunk_count += 1;
        received.extend_from_slice(&chunk);
    }
    assert_eq!(received.as_slice(), SSE_FULL_BODY.as_bytes());
    assert!(
        first_chunk_len > 0 && first_chunk_len < SSE_FULL_BODY.len(),
        "first upstream chunk should be forwarded before the stream completes (first={first_chunk_len}, total={})",
        SSE_FULL_BODY.len()
    );

    {
        let recorded = upstream.state.recorded.lock().unwrap();
        assert_eq!(recorded.len(), 1);
        assert_eq!(recorded[0].body["model"], "model-a-1");
        assert_eq!(recorded[0].body["stream"], true);
        assert_eq!(recorded[0].headers.get("x-test-mode").unwrap(), "sse");
    }

    let events = gateway.sink.wait_for(1, Duration::from_secs(1)).await;
    assert_eq!(events.len(), 1);
    let event = &events[0];
    assert_uuid_v4(event);
    assert_eq!(event["status"], "ok");
    assert_eq!(event["httpStatus"], 200);
    assert_eq!(event["stream"], true);
    assert_eq!(event["accountId"], "u0002");
    assert_eq!(event["modelAlias"], "AGI");
    assert_eq!(event["providerName"], "provider-a");
    assert_eq!(event["upstreamModel"], "model-a-1");
    assert_eq!(event["targetId"], 7);
    let routing_bucket = event["routingBucket"].as_u64().expect("routingBucket");
    assert!(
        routing_bucket < 50,
        "routing bucket {routing_bucket} out of total weight 50"
    );
    assert_eq!(event["promptTokens"], 7);
    assert!(event["cacheCreationTokens"].is_null());
    assert!(event["cacheReadTokens"].is_null());
    assert_eq!(event["completionTokens"], 9);
    assert_eq!(event["totalTokens"], 16);
    assert!(event["cacheCreationPricePerM"].is_null());
    assert!(event["cacheReadPricePerM"].is_null());
    assert_eq!(event["error"], Value::Null);
    assert!(event["ttftMs"].as_u64().is_some());
    assert!(event["durationMs"].as_u64().is_some());
    assert!(event["ttftMs"].as_u64().unwrap() <= event["durationMs"].as_u64().unwrap());
}

#[tokio::test]
async fn stream_error_marks_usage_error_but_passes_body_through() {
    let upstream = start_upstream().await;
    let gateway = start_gateway(Some(single_target_snapshot(&upstream)), Duration::from_secs(5)).await;
    let response = post_to(
        &gateway,
        "/v1/chat/completions",
        Some(&token("u0001")),
        br#"{"model":"AGI","stream":true,"messages":[]}"#,
        &[("x-test-mode", "sse-error")],
    )
    .await;
    assert_eq!(response.status(), 200);
    assert_eq!(response.headers().get("content-type").unwrap(), "text/event-stream");
    assert_eq!(response.headers().get("x-upstream-marker").unwrap(), "marker-sse-error");
    let bytes = response.bytes().await.unwrap();
    assert_eq!(bytes.as_ref(), SSE_ERROR_BODY.as_bytes());

    let events = gateway.sink.wait_for(1, Duration::from_secs(1)).await;
    assert_eq!(events.len(), 1);
    let event = &events[0];
    assert_eq!(event["status"], "error");
    assert_eq!(event["error"], "upstream_stream_error");
    assert_eq!(event["httpStatus"], 200);
    assert_eq!(event["stream"], true);
    assert_eq!(event["providerName"], "provider-a");
    assert_eq!(event["targetId"], 7);
    assert!(event["promptTokens"].is_null());
    assert!(event["cacheCreationTokens"].is_null());
    assert!(event["cacheReadTokens"].is_null());
    assert!(event["completionTokens"].is_null());
    assert!(event["totalTokens"].is_null());
    assert!(event["ttftMs"].as_u64().is_some());
    assert!(!event.to_string().contains("stream exploded"));
}

#[tokio::test]
async fn upstream_non_2xx_status_and_body_pass_through_and_mark_error() {
    let upstream = start_upstream().await;
    let gateway = start_gateway(Some(single_target_snapshot(&upstream)), Duration::from_secs(5)).await;
    let response = post_to(
        &gateway,
        "/v1/chat/completions",
        Some(&token("u0001")),
        br#"{"model":"AGI","messages":[]}"#,
        &[("x-test-mode", "status500")],
    )
    .await;
    assert_eq!(response.status(), 500);
    assert_eq!(response.headers().get("content-type").unwrap(), "application/json");
    assert_eq!(response.headers().get("x-upstream-marker").unwrap(), "marker-500");
    assert!(response.headers().get("content-length").is_none());
    let bytes = response.bytes().await.unwrap();
    assert_eq!(bytes.as_ref(), ERROR_500_BODY.as_bytes());

    let events = gateway.sink.wait_for(1, Duration::from_secs(1)).await;
    assert_eq!(events.len(), 1);
    let event = &events[0];
    assert_eq!(event["status"], "error");
    assert_eq!(event["error"], "upstream_http_500");
    assert_eq!(event["httpStatus"], 500);
    assert_eq!(event["providerName"], "provider-a");
    assert_eq!(event["targetId"], 7);
    let routing_bucket = event["routingBucket"].as_u64().expect("routingBucket");
    assert!(
        routing_bucket < 50,
        "routing bucket {routing_bucket} out of total weight 50"
    );
    assert_eq!(event["stream"], false);
    assert!(event["promptTokens"].is_null());
    assert!(event["cacheCreationTokens"].is_null());
    assert!(event["cacheReadTokens"].is_null());
    assert!(event["completionTokens"].is_null());
    assert!(event["totalTokens"].is_null());
    assert!(event["ttftMs"].as_u64().is_some());
    assert!(!event.to_string().contains("provider exploded"));
}

#[tokio::test]
async fn upstream_connect_failure_returns_502_and_emits_error_event() {
    let snapshot = make_snapshot_with_version(
        1,
        json!([
            target_json(7, "provider-a", "http://127.0.0.1:1/v1", "model-a-1", "high", 50, PROVIDER_A_KEY, 0.15, 0.6, "v1")
        ]),
    );
    let gateway = start_gateway(Some(snapshot), Duration::from_secs(5)).await;
    let response = post_to(
        &gateway,
        "/v1/chat/completions",
        Some(&token("u0001")),
        br#"{"model":"AGI","messages":[]}"#,
        &[],
    )
    .await;
    assert_eq!(response.status(), 502);
    let error = json_body(response).await;
    assert_eq!(
        error,
        json!({"error": {"message": "upstream request failed", "type": "upstream_error"}})
    );

    let events = gateway.sink.wait_for(1, Duration::from_secs(1)).await;
    assert_eq!(events.len(), 1);
    let event = &events[0];
    assert_eq!(event["status"], "error");
    assert_eq!(event["error"], "upstream_request_failed");
    assert_eq!(event["httpStatus"], 502);
    assert_eq!(event["providerName"], "provider-a");
    assert_eq!(event["upstreamModel"], "model-a-1");
    assert_eq!(event["targetId"], 7);
    let routing_bucket = event["routingBucket"].as_u64().expect("routingBucket");
    assert!(
        routing_bucket < 50,
        "routing bucket {routing_bucket} out of total weight 50"
    );
    assert_eq!(event["stream"], false);
    assert_eq!(event["accountId"], "u0001");
    assert_eq!(event["modelAlias"], "AGI");
    assert!(event["ttftMs"].is_null());
    assert!(event["promptTokens"].is_null());
    assert!(event["cacheCreationTokens"].is_null());
    assert!(event["cacheReadTokens"].is_null());
    assert!(event["completionTokens"].is_null());
    assert!(event["totalTokens"].is_null());
    assert!(event["durationMs"].as_u64().is_some());
}

#[tokio::test]
async fn upstream_non_stream_timeout_returns_502_and_emits_error_event() {
    let upstream = start_upstream().await;
    let gateway = start_gateway(Some(single_target_snapshot(&upstream)), Duration::from_millis(120)).await;
    let started = Instant::now();
    let response = post_to(
        &gateway,
        "/v1/chat/completions",
        Some(&token("u0001")),
        br#"{"model":"AGI","stream":false,"messages":[]}"#,
        &[("x-test-mode", "slow")],
    )
    .await;
    let elapsed = started.elapsed();
    assert_eq!(response.status(), 502);
    assert!(
        elapsed >= Duration::from_millis(100) && elapsed < Duration::from_millis(450),
        "expected upstream timeout around 120ms, got {:?}",
        elapsed
    );
    let error = json_body(response).await;
    assert_eq!(
        error,
        json!({"error": {"message": "upstream request failed", "type": "upstream_error"}})
    );
    let events = gateway.sink.wait_for(1, Duration::from_secs(1)).await;
    let event = &events[0];
    assert_eq!(event["status"], "error");
    assert_eq!(event["error"], "upstream_request_failed");
    assert_eq!(event["httpStatus"], 502);
    assert_eq!(event["stream"], false);
    assert!(event["ttftMs"].is_null());
    assert!(event["durationMs"].as_u64().unwrap() >= 100);
    assert_eq!(event["targetId"], 7);
}

#[tokio::test]
async fn streaming_response_header_timeout_returns_502_and_emits_error_event() {
    let upstream = start_upstream().await;
    let gateway = start_gateway_with_timeouts(
        Some(single_target_snapshot(&upstream)),
        Duration::from_millis(80),
        Duration::from_secs(2),
    )
    .await;
    let started = Instant::now();
    let response = post_to(
        &gateway,
        "/v1/chat/completions",
        Some(&token("u0001")),
        br#"{"model":"AGI","stream":true,"messages":[]}"#,
        &[("x-test-mode", "sse-delayed-headers")],
    )
    .await;
    let elapsed = started.elapsed();
    assert_eq!(response.status(), 502);
    assert!(
        elapsed >= Duration::from_millis(60) && elapsed < Duration::from_millis(450),
        "expected streaming header timeout around 80ms, got {:?}",
        elapsed
    );
    let error = json_body(response).await;
    assert_eq!(
        error,
        json!({"error": {"message": "upstream request failed", "type": "upstream_error"}})
    );
    let events = gateway.sink.wait_for(1, Duration::from_secs(1)).await;
    let event = &events[0];
    assert_eq!(event["status"], "error");
    assert_eq!(event["error"], "upstream_request_failed");
    assert_eq!(event["httpStatus"], 502);
    assert_eq!(event["stream"], true);
    assert!(event["ttftMs"].is_null());
    assert_eq!(event["targetId"], 7);
}

#[tokio::test]
async fn streaming_first_chunk_wait_uses_idle_timeout_not_header_timeout() {
    let upstream = start_upstream().await;
    let gateway = start_gateway_with_timeouts(
        Some(single_target_snapshot(&upstream)),
        Duration::from_millis(60),
        Duration::from_millis(600),
    )
    .await;
    let response = post_to(
        &gateway,
        "/v1/chat/completions",
        Some(&token("u0001")),
        br#"{"model":"AGI","stream":true,"messages":[]}"#,
        &[("x-test-mode", "sse-delayed")],
    )
    .await;
    assert_eq!(response.status(), 200);
    let bytes = response.bytes().await.unwrap();
    assert_eq!(bytes.as_ref(), SSE_FULL_BODY.as_bytes());
    let events = gateway.sink.wait_for(1, Duration::from_secs(2)).await;
    let event = &events[0];
    assert_eq!(event["status"], "ok");
    assert_eq!(event["stream"], true);
    assert_eq!(event["promptTokens"], 7);
    assert!(event["cacheCreationTokens"].is_null());
    assert!(event["cacheReadTokens"].is_null());
    assert_eq!(event["completionTokens"], 9);
    assert_eq!(event["totalTokens"], 16);
    assert!(event["cacheCreationPricePerM"].is_null());
    assert!(event["cacheReadPricePerM"].is_null());
}

#[tokio::test]
async fn streaming_idle_timeout_aborts_stream_and_emits_error_event() {
    let upstream = start_upstream().await;
    let gateway = start_gateway_with_timeouts(
        Some(single_target_snapshot(&upstream)),
        Duration::from_secs(2),
        Duration::from_millis(60),
    )
    .await;
    let started = Instant::now();
    let response = post_to(
        &gateway,
        "/v1/chat/completions",
        Some(&token("u0001")),
        br#"{"model":"AGI","stream":true,"messages":[]}"#,
        &[("x-test-mode", "sse-delayed")],
    )
    .await;
    assert_eq!(response.status(), 200);
    let body = response.bytes().await;
    assert!(body.is_err(), "idle timeout must abort the streaming body");
    assert!(
        started.elapsed() < Duration::from_millis(1000),
        "idle timeout should fire well before the upstream delay ends"
    );
    let events = gateway.sink.wait_for(1, Duration::from_secs(2)).await;
    let event = &events[0];
    assert_eq!(event["status"], "error");
    assert_eq!(event["error"], "upstream_stream_timeout");
    assert_eq!(event["httpStatus"], 200);
    assert_eq!(event["stream"], true);
    assert!(event["ttftMs"].is_null());
    assert!(event["promptTokens"].is_null());
    assert!(event["completionTokens"].is_null());
    assert_eq!(event["targetId"], 7);
}

#[tokio::test]
async fn paths_outside_chat_completions_are_rejected_without_forwarding() {
    let upstream = start_upstream().await;
    let gateway = start_gateway(Some(single_target_snapshot(&upstream)), Duration::from_secs(5)).await;
    let body = br#"{"model":"AGI","messages":[]}"#;
    for path in [
        "/v1/embeddings",
        "/v1/files",
        "/v1/models",
        "/v1/chat/completions/extra",
    ] {
        let response = post_to(&gateway, path, Some(&token("u0001")), body, &[]).await;
        assert_eq!(response.status(), 404, "path should be rejected: {path}");
        let error = json_body(response).await;
        assert_eq!(
            error,
            json!({"error": {"message": "not found", "type": "invalid_request_error"}})
        );
    }
    for path in [
        "/v1/../admin",
        "/v1/%2e%2e/admin",
        "/v1/chat/completions/../../admin",
        "/v1/chat/completions/",
    ] {
        assert_eq!(
            raw_post_status(&gateway, path, &token("u0001")).await,
            404,
            "path should be rejected: {path}"
        );
    }
    assert!(upstream.state.recorded.lock().unwrap().is_empty());
    assert!(gateway.sink.parsed().is_empty());
}

#[tokio::test]
async fn client_disconnect_mid_stream_emits_cancelled_event() {
    let upstream = start_upstream().await;
    let gateway = start_gateway(Some(single_target_snapshot(&upstream)), Duration::from_secs(5)).await;
    let mut response = post_to(
        &gateway,
        "/v1/chat/completions",
        Some(&token("u0001")),
        br#"{"model":"AGI","stream":true,"messages":[]}"#,
        &[("x-test-mode", "sse-slow")],
    )
    .await;
    assert_eq!(response.status(), 200);
    let first = response.chunk().await.unwrap().expect("first upstream chunk");
    assert!(!first.is_empty());
    drop(response);

    let events = gateway.sink.wait_for(1, Duration::from_secs(5)).await;
    assert_eq!(events.len(), 1);
    let event = &events[0];
    assert_uuid_v4(event);
    assert_eq!(event["status"], "cancelled");
    assert_eq!(event["error"], "client_disconnected");
    assert_eq!(event["httpStatus"], 200);
    assert_eq!(event["accountId"], "u0001");
    assert_eq!(event["modelAlias"], "AGI");
    assert_eq!(event["providerName"], "provider-a");
    assert_eq!(event["upstreamModel"], "model-a-1");
    assert_eq!(event["targetId"], 7);
    let routing_bucket = event["routingBucket"].as_u64().expect("routingBucket");
    assert!(
        routing_bucket < 50,
        "routing bucket {routing_bucket} out of total weight 50"
    );
    assert_eq!(event["stream"], true);
    assert!(event["ttftMs"].as_u64().is_some());
    assert!(event["durationMs"].as_u64().is_some());
    assert!(event["promptTokens"].is_null());
    assert!(event["cacheCreationTokens"].is_null());
    assert!(event["cacheReadTokens"].is_null());
    assert!(event["completionTokens"].is_null());
    assert!(event["totalTokens"].is_null());
    assert_eq!(event["endpoint"], "/v1/chat/completions");

    tokio::time::sleep(Duration::from_millis(300)).await;
    assert_eq!(gateway.sink.len(), 1, "cancelled request emits exactly one event");
    assert_eq!(upstream.state.recorded.lock().unwrap().len(), 1);
}

#[tokio::test]
async fn unreachable_redis_does_not_affect_responses() {
    let upstream = start_upstream().await;
    let sink: Arc<dyn UsageSink> = Arc::new(RedisSink::new(
        "redis://127.0.0.1:1/",
        "test:usage:events".to_owned(),
        Duration::from_millis(80),
    ));
    let (addr, server) = spawn_gateway(
        Some(single_target_snapshot(&upstream)),
        Duration::from_secs(5),
        Duration::from_secs(5),
        sink,
    )
    .await;
    let gateway = Gateway {
        addr,
        sink: Arc::new(RecordingSink::default()),
        server,
    };
    let started = Instant::now();
    let response = post_to(
        &gateway,
        "/v1/chat/completions",
        Some(&token("u0001")),
        br#"{"model":"AGI","messages":[]}"#,
        &[("x-test-mode", "json")],
    )
    .await;
    assert_eq!(response.status(), 200);
    let bytes = response.bytes().await.unwrap();
    assert_eq!(bytes.as_ref(), JSON_RESPONSE_BODY.as_bytes());
    assert!(
        started.elapsed() < Duration::from_secs(2),
        "redis failure must not delay the response"
    );
    tokio::time::sleep(Duration::from_millis(160)).await;
    let health = get_to(&gateway, "/health", None).await;
    assert_eq!(health.status(), 200);
}

#[derive(Clone)]
enum ConfigMode {
    Valid(u64),
    InvalidEffort(u64),
    Status(u16),
    Invalid,
}

struct ConfigState {
    mode: Mutex<ConfigMode>,
    tokens: Mutex<Vec<String>>,
}

async fn config_handler(State(state): State<Arc<ConfigState>>, req: Request) -> Response {
    let token = req
        .headers()
        .get("x-gateway-token")
        .and_then(|value| value.to_str().ok())
        .unwrap_or("")
        .to_owned();
    state.tokens.lock().unwrap().push(token.clone());
    if token != CONFIG_TOKEN {
        return raw_response(
            StatusCode::UNAUTHORIZED,
            "application/json",
            r#"{"ok":false,"error":"unauthorized"}"#,
        );
    }
    let mode = state.mode.lock().unwrap().clone();
    match mode {
        ConfigMode::Valid(version) => {
            let payload = json!({
                "version": version,
                "model": "AGI",
                "targets": [{
                    "id": version,
                    "providerId": 1,
                    "providerName": "provider-a",
                    "baseUrl": "http://127.0.0.1:1/v1",
                    "apiKey": PROVIDER_A_KEY,
                    "upstreamModel": format!("model-a-{version}"),
                    "effort": if version % 2 == 0 { "low" } else { "high" },
                    "weight": 50,
                    "enabled": true,
                    "inputPricePerM": 0.15,
                    "outputPricePerM": 0.6,
                    "currency": "USD",
                    "priceVersion": "v1"
                }]
            });
            raw_response(StatusCode::OK, "application/json", payload.to_string())
        }
        ConfigMode::InvalidEffort(version) => {
            let payload = json!({
                "version": version,
                "model": "AGI",
                "targets": [{
                    "id": version,
                    "providerId": 1,
                    "providerName": "provider-a",
                    "baseUrl": "http://127.0.0.1:1/v1",
                    "apiKey": PROVIDER_A_KEY,
                    "upstreamModel": format!("model-a-{version}"),
                    "effort": "extreme",
                    "weight": 50,
                    "enabled": true
                }]
            });
            raw_response(StatusCode::OK, "application/json", payload.to_string())
        }
        ConfigMode::Status(status) => raw_response(
            StatusCode::from_u16(status).unwrap(),
            "application/json",
            format!(r#"{{"ok":false,"error":"status {status}"}}"#),
        ),
        ConfigMode::Invalid => raw_response(StatusCode::OK, "application/json", "{not valid json"),
    }
}

async fn start_config_server() -> (SocketAddr, Arc<ConfigState>, JoinHandle<()>) {
    let state = Arc::new(ConfigState {
        mode: Mutex::new(ConfigMode::Valid(1)),
        tokens: Mutex::new(Vec::new()),
    });
    let app = Router::new()
        .fallback(config_handler)
        .with_state(state.clone());
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let server = tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });
    (addr, state, server)
}

async fn wait_for_version(store: &ConfigStore, version: u64, timeout: Duration) {
    let deadline = Instant::now() + timeout;
    loop {
        if store.read().await.as_ref().map(|snapshot| snapshot.version) == Some(version) {
            return;
        }
        assert!(
            Instant::now() < deadline,
            "config version {version} not loaded within {timeout:?}"
        );
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
}

#[tokio::test]
async fn config_poller_loads_replaces_and_keeps_snapshot_on_failures() {
    let (config_addr, config_state, config_server) = start_config_server().await;
    let store = new_store();
    let url = format!("http://{config_addr}/internal/gateway/config");
    let poller = tokio::spawn(run_poller(
        store.clone(),
        test_client(),
        url,
        CONFIG_TOKEN.to_owned(),
        Duration::from_millis(20),
    ));
    wait_for_version(&store, 1, Duration::from_secs(3)).await;
    {
        let guard = store.read().await;
        let snapshot = guard.as_ref().unwrap();
        assert_eq!(snapshot.version, 1);
        assert_eq!(snapshot.model, "AGI");
        assert_eq!(snapshot.targets.len(), 1);
        assert_eq!(snapshot.targets[0].id, 1);
        assert_eq!(snapshot.targets[0].upstream_model, "model-a-1");
        assert_eq!(snapshot.targets[0].effort, "high");
        assert_eq!(snapshot.targets[0].api_key, PROVIDER_A_KEY);
    }
    {
        let tokens = config_state.tokens.lock().unwrap();
        assert!(!tokens.is_empty());
        assert!(tokens.iter().all(|token| token == CONFIG_TOKEN));
    }

    *config_state.mode.lock().unwrap() = ConfigMode::Status(500);
    tokio::time::sleep(Duration::from_millis(120)).await;
    assert_eq!(
        store.read().await.as_ref().map(|snapshot| snapshot.version),
        Some(1),
        "HTTP error must keep the previous snapshot"
    );

    *config_state.mode.lock().unwrap() = ConfigMode::Invalid;
    tokio::time::sleep(Duration::from_millis(120)).await;
    assert_eq!(
        store.read().await.as_ref().map(|snapshot| snapshot.version),
        Some(1),
        "invalid payload must keep the previous snapshot"
    );

    *config_state.mode.lock().unwrap() = ConfigMode::InvalidEffort(2);
    tokio::time::sleep(Duration::from_millis(120)).await;
    assert_eq!(
        store.read().await.as_ref().map(|snapshot| snapshot.version),
        Some(1),
        "invalid effort must keep the previous snapshot"
    );

    *config_state.mode.lock().unwrap() = ConfigMode::Valid(2);
    wait_for_version(&store, 2, Duration::from_secs(3)).await;
    {
        let guard = store.read().await;
        let snapshot = guard.as_ref().unwrap();
        assert_eq!(snapshot.version, 2);
        assert_eq!(snapshot.model, "AGI");
        assert_eq!(snapshot.targets.len(), 1);
        assert_eq!(snapshot.targets[0].id, 2);
        assert_eq!(snapshot.targets[0].upstream_model, "model-a-2");
        assert_eq!(snapshot.targets[0].effort, "low");
        assert_eq!(snapshot.targets[0].api_key, PROVIDER_A_KEY);
    }
    poller.abort();
    config_server.abort();
}

#[tokio::test]
async fn config_fetch_reports_http_and_parse_failures_and_requires_gateway_token() {
    let (config_addr, config_state, config_server) = start_config_server().await;
    let url = format!("http://{config_addr}/internal/gateway/config");
    let client = test_client();

    *config_state.mode.lock().unwrap() = ConfigMode::Status(503);
    assert_eq!(
        fetch_snapshot(&client, &url, CONFIG_TOKEN).await.unwrap_err(),
        PollError::Status(503)
    );

    *config_state.mode.lock().unwrap() = ConfigMode::Invalid;
    let error = fetch_snapshot(&client, &url, CONFIG_TOKEN).await.unwrap_err();
    assert!(matches!(error, PollError::Parse(_)), "unexpected error: {error}");

    *config_state.mode.lock().unwrap() = ConfigMode::Valid(4);
    let error = fetch_snapshot(&client, &url, "wrong-token").await.unwrap_err();
    assert_eq!(error, PollError::Status(401));

    let snapshot = fetch_snapshot(&client, &url, CONFIG_TOKEN).await.unwrap();
    assert_eq!(snapshot.version, 4);
    assert_eq!(snapshot.model, "AGI");
    assert_eq!(snapshot.targets.len(), 1);
    assert_eq!(snapshot.targets[0].id, 4);
    assert_eq!(snapshot.targets[0].upstream_model, "model-a-4");
    assert_eq!(snapshot.targets[0].effort, "low");
    config_server.abort();
}
