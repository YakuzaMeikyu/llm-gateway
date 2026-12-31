use std::pin::Pin;
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use axum::body::Body;
use axum::extract::{Request, State};
use axum::http::header::{AUTHORIZATION, CONTENT_TYPE};
use axum::http::{HeaderMap, HeaderValue, Method, StatusCode};
use axum::response::Response;
use axum::routing::{any, get};
use axum::Router;
use bytes::Bytes;
use futures_util::stream::Stream;
use futures_util::StreamExt;
use serde::Serialize;
use serde_json::{json, Value};

use crate::auth;
use crate::config::{ConfigStore, TargetConfig};
use crate::routing::RoutingState;
use crate::usage::{BodyParser, BoxError, ParsedStream, StreamIdleTimeout, UsageGuard, UsageSink};

const MAX_REQUEST_BODY_BYTES: usize = 32 * 1024 * 1024;
const ALLOWED_PROXY_PATH: &str = "/v1/chat/completions";

const STRIPPED_REQUEST_HEADERS: &[&str] = &[
    "authorization",
    "host",
    "content-length",
    "connection",
    "accept-encoding",
    "transfer-encoding",
    "keep-alive",
    "upgrade",
    "te",
    "trailer",
];

const STRIPPED_RESPONSE_HEADERS: &[&str] = &[
    "connection",
    "keep-alive",
    "proxy-authenticate",
    "proxy-authorization",
    "proxy-connection",
    "te",
    "trailer",
    "transfer-encoding",
    "upgrade",
    "content-length",
];

pub struct AppState {
    pub config: ConfigStore,
    pub agent_secret: Vec<u8>,
    pub sink: Arc<dyn UsageSink>,
    pub http: reqwest::Client,
    pub upstream_timeout: Duration,
    pub stream_idle_timeout: Duration,
    pub routing: RoutingState,
    pub started: Instant,
}

pub fn build_router(state: Arc<AppState>) -> Router {
    Router::new()
        .route("/health", get(health))
        .route("/v1/*path", any(v1_entry))
        .with_state(state)
}

#[derive(Serialize)]
struct ErrorEnvelope {
    error: ErrorBody,
}

#[derive(Serialize)]
struct ErrorBody {
    message: String,
    #[serde(rename = "type")]
    kind: &'static str,
}

fn json_response<T: Serialize>(status: StatusCode, body: &T) -> Response {
    let bytes = serde_json::to_vec(body).unwrap_or_else(|_| {
        b"{\"error\":{\"message\":\"internal error\",\"type\":\"server_error\"}}".to_vec()
    });
    let mut response = Response::new(Body::from(bytes));
    *response.status_mut() = status;
    response
        .headers_mut()
        .insert(CONTENT_TYPE, HeaderValue::from_static("application/json"));
    response
}

fn error_response(status: StatusCode, message: impl Into<String>, kind: &'static str) -> Response {
    json_response(
        status,
        &ErrorEnvelope {
            error: ErrorBody {
                message: message.into(),
                kind,
            },
        },
    )
}

fn unauthorized() -> Response {
    error_response(
        StatusCode::UNAUTHORIZED,
        "invalid api key",
        "authentication_error",
    )
}

async fn health(State(state): State<Arc<AppState>>) -> Response {
    let snapshot = state.config.read().await.clone();
    let (config_loaded, config_version) = match snapshot.as_ref() {
        Some(snapshot) => (true, snapshot.version),
        None => (false, 0),
    };
    let uptime_ms = state.started.elapsed().as_millis() as u64;
    json_response(
        StatusCode::OK,
        &json!({
            "ok": true,
            "configLoaded": config_loaded,
            "configVersion": config_version,
            "uptimeMs": uptime_ms,
        }),
    )
}

async fn v1_entry(State(state): State<Arc<AppState>>, req: Request) -> Response {
    let method = req.method().clone();
    let path = req.uri().path().to_owned();
    if method == Method::GET {
        if path == "/v1/models" {
            return list_models(state, req).await;
        }
        return error_response(StatusCode::NOT_FOUND, "not found", "invalid_request_error");
    }
    if method == Method::POST {
        if path != ALLOWED_PROXY_PATH {
            return error_response(StatusCode::NOT_FOUND, "not found", "invalid_request_error");
        }
        return proxy(state, req).await;
    }
    error_response(
        StatusCode::METHOD_NOT_ALLOWED,
        "method not allowed",
        "invalid_request_error",
    )
}

async fn list_models(state: Arc<AppState>, req: Request) -> Response {
    if auth::authenticate(&state.agent_secret, req.headers()).is_none() {
        return unauthorized();
    }
    let snapshot = state.config.read().await.clone();
    let created = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs())
        .unwrap_or(0);
    let data: Vec<Value> = match snapshot.as_ref() {
        Some(snapshot) => vec![json!({
            "id": snapshot.model,
            "object": "model",
            "created": created,
            "owned_by": "wechat-push",
        })],
        None => Vec::new(),
    };
    json_response(StatusCode::OK, &json!({"object": "list", "data": data}))
}

async fn proxy(state: Arc<AppState>, req: Request) -> Response {
    let started = Instant::now();
    let Some(agent_id) = auth::authenticate(&state.agent_secret, req.headers()) else {
        return unauthorized();
    };
    let (parts, body) = req.into_parts();
    let path = parts.uri.path().to_owned();
    let query = parts.uri.query().map(str::to_owned);
    let request_headers = parts.headers;
    if path != ALLOWED_PROXY_PATH {
        return error_response(StatusCode::NOT_FOUND, "not found", "invalid_request_error");
    }

    let snapshot = state.config.read().await.clone();
    let Some(snapshot) = snapshot else {
        return error_response(
            StatusCode::SERVICE_UNAVAILABLE,
            "configuration not loaded",
            "server_error",
        );
    };

    let body_bytes = match axum::body::to_bytes(body, MAX_REQUEST_BODY_BYTES).await {
        Ok(bytes) => bytes,
        Err(_) => {
            return error_response(
                StatusCode::BAD_REQUEST,
                "invalid request body",
                "invalid_request_error",
            )
        }
    };
    let mut payload: Value = match serde_json::from_slice(&body_bytes) {
        Ok(value) => value,
        Err(_) => {
            return error_response(
                StatusCode::BAD_REQUEST,
                "request body must be a JSON object",
                "invalid_request_error",
            )
        }
    };
    let Some(object) = payload.as_object_mut() else {
        return error_response(
            StatusCode::BAD_REQUEST,
            "request body must be a JSON object",
            "invalid_request_error",
        );
    };
    let Some(requested_model) = object
        .get("model")
        .and_then(|model| model.as_str())
        .map(str::to_owned)
    else {
        return error_response(
            StatusCode::BAD_REQUEST,
            "model must be a string",
            "invalid_request_error",
        );
    };
    let stream_requested = object
        .get("stream")
        .and_then(|stream| stream.as_bool())
        .unwrap_or(false);
    let endpoint = path.clone();

    if requested_model != snapshot.model {
        let mut guard = UsageGuard::new(
            state.sink.clone(),
            started,
            &agent_id,
            Some(&requested_model),
            &endpoint,
            Some(stream_requested),
            None,
            None,
        );
        guard.set_http_status(StatusCode::NOT_FOUND.as_u16());
        guard.finish_with_error("unknown_model");
        return error_response(
            StatusCode::NOT_FOUND,
            format!("unknown model: {requested_model}"),
            "invalid_request_error",
        );
    }

    let now_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0);
    let Some(selection) = state.routing.select(now_ms, &snapshot.model, &snapshot.targets) else {
        let mut guard = UsageGuard::new(
            state.sink.clone(),
            started,
            &agent_id,
            Some(&snapshot.model),
            &endpoint,
            Some(stream_requested),
            None,
            None,
        );
        guard.set_http_status(StatusCode::SERVICE_UNAVAILABLE.as_u16());
        guard.finish_with_error("no_enabled_targets");
        return error_response(
            StatusCode::SERVICE_UNAVAILABLE,
            "no enabled targets",
            "server_error",
        );
    };
    let target: &TargetConfig = selection.target;
    let mut guard = UsageGuard::new(
        state.sink.clone(),
        started,
        &agent_id,
        Some(&snapshot.model),
        &endpoint,
        Some(stream_requested),
        Some(target),
        Some(selection.bucket),
    );

    let Some(outgoing_body) =
        prepare_upstream_body(&mut payload, &target.upstream_model, &target.effort)
    else {
        guard.set_http_status(StatusCode::BAD_REQUEST.as_u16());
        guard.finish_with_error("invalid_request_body");
        return error_response(
            StatusCode::BAD_REQUEST,
            "invalid request body",
            "invalid_request_error",
        );
    };

    let mut outgoing_headers = filter_request_headers(&request_headers);
    let authorization = match HeaderValue::from_str(&format!("Bearer {}", target.api_key)) {
        Ok(value) => value,
        Err(_) => {
            guard.set_http_status(StatusCode::BAD_GATEWAY.as_u16());
            guard.finish_with_error("upstream_request_failed");
            return error_response(
                StatusCode::BAD_GATEWAY,
                "upstream request failed",
                "upstream_error",
            );
        }
    };
    outgoing_headers.insert(AUTHORIZATION, authorization);

    let Some(url) = build_upstream_url(&target.base_url, &path, query.as_deref()) else {
        guard.set_http_status(StatusCode::NOT_FOUND.as_u16());
        guard.finish_with_error("invalid_request_path");
        return error_response(StatusCode::NOT_FOUND, "not found", "invalid_request_error");
    };
    let mut builder = state
        .http
        .post(&url)
        .headers(outgoing_headers)
        .body(outgoing_body);
    if !stream_requested {
        builder = builder.timeout(state.upstream_timeout);
    }
    let sent = if stream_requested {
        match tokio::time::timeout(state.upstream_timeout, builder.send()).await {
            Ok(result) => result,
            Err(_) => {
                eprintln!("[gateway] upstream request failed reason=timeout endpoint={endpoint}");
                guard.set_http_status(StatusCode::BAD_GATEWAY.as_u16());
                guard.finish_with_error("upstream_request_failed");
                return error_response(
                    StatusCode::BAD_GATEWAY,
                    "upstream request failed",
                    "upstream_error",
                );
            }
        }
    } else {
        builder.send().await
    };
    let upstream = match sent {
        Ok(response) => response,
        Err(error) => {
            let reason = if error.is_timeout() {
                "timeout"
            } else if error.is_connect() {
                "connect"
            } else {
                "request"
            };
            eprintln!("[gateway] upstream request failed reason={reason} endpoint={endpoint}");
            guard.set_http_status(StatusCode::BAD_GATEWAY.as_u16());
            guard.finish_with_error("upstream_request_failed");
            return error_response(
                StatusCode::BAD_GATEWAY,
                "upstream request failed",
                "upstream_error",
            );
        }
    };

    let status = upstream.status();
    let response_headers = upstream.headers().clone();
    let sse = response_is_sse(stream_requested, &response_headers);
    guard.set_http_status(status.as_u16());
    if !status.is_success() {
        guard.record_error(&format!("upstream_http_{}", status.as_u16()));
        eprintln!(
            "[gateway] upstream returned status={} endpoint={endpoint}",
            status.as_u16()
        );
    }

    let mapped: Pin<Box<dyn Stream<Item = Result<Bytes, BoxError>> + Send>> =
        if stream_requested || sse {
            Box::pin(stream_with_idle_timeout(
                upstream.bytes_stream(),
                state.stream_idle_timeout,
            ))
        } else {
            Box::pin(
                upstream
                    .bytes_stream()
                    .map(|result| result.map_err(|error| -> BoxError { Box::new(error) })),
            )
        };
    let parsed = ParsedStream::new(mapped, guard, BodyParser::new(sse));
    let mut response = Response::new(Body::from_stream(parsed));
    *response.status_mut() = status;
    let connection_headers = connection_tokens(&response_headers);
    for (name, value) in response_headers.iter() {
        if response_header_allowed(name.as_str(), &connection_headers) {
            response.headers_mut().append(name.clone(), value.clone());
        }
    }
    response
}

fn stream_with_idle_timeout<S>(
    upstream: S,
    idle_timeout: Duration,
) -> impl Stream<Item = Result<Bytes, BoxError>>
where
    S: Stream<Item = Result<Bytes, reqwest::Error>>,
{
    let upstream = Box::pin(upstream);
    futures_util::stream::unfold((upstream, true), move |(mut upstream, active)| async move {
        if !active {
            return None;
        }
        match tokio::time::timeout(idle_timeout, upstream.next()).await {
            Ok(Some(Ok(chunk))) => Some((Ok(chunk), (upstream, true))),
            Ok(Some(Err(error))) => Some((
                Err(Box::new(error) as BoxError),
                (upstream, false),
            )),
            Ok(None) => None,
            Err(_) => {
                eprintln!(
                    "[gateway] upstream stream idle timeout after {}ms",
                    idle_timeout.as_millis()
                );
                Some((
                    Err(Box::new(StreamIdleTimeout) as BoxError),
                    (upstream, false),
                ))
            }
        }
    })
}

fn build_upstream_url(
    base_url: &str,
    original_path: &str,
    query: Option<&str>,
) -> Option<String> {
    if original_path != ALLOWED_PROXY_PATH {
        return None;
    }
    let base = base_url.trim_end_matches('/');
    let path = original_path.strip_prefix("/v1").unwrap_or(original_path);
    let mut url = format!("{base}{path}");
    if let Some(query) = query {
        if !query.is_empty() {
            url.push('?');
            url.push_str(query);
        }
    }
    Some(url)
}

fn prepare_upstream_body(payload: &mut Value, upstream_model: &str, effort: &str) -> Option<Vec<u8>> {
    let object = payload.as_object_mut()?;
    object.insert("model".to_owned(), Value::String(upstream_model.to_owned()));
    if effort == "off" {
        object.remove("reasoning_effort");
    } else {
        object.insert(
            "reasoning_effort".to_owned(),
            Value::String(effort.to_owned()),
        );
    }
    serde_json::to_vec(payload).ok()
}

fn connection_tokens(headers: &HeaderMap) -> Vec<String> {
    let mut tokens = Vec::new();
    for value in headers.get_all("connection") {
        let Ok(text) = value.to_str() else {
            continue;
        };
        for token in text.split(',') {
            let token = token.trim().to_ascii_lowercase();
            if !token.is_empty() {
                tokens.push(token);
            }
        }
    }
    tokens
}

fn stripped_request_header(name: &str, connection_headers: &[String]) -> bool {
    STRIPPED_REQUEST_HEADERS.contains(&name)
        || name.starts_with("proxy-")
        || connection_headers.iter().any(|token| token == name)
}

fn stripped_response_header(name: &str, connection_headers: &[String]) -> bool {
    STRIPPED_RESPONSE_HEADERS.contains(&name)
        || name.starts_with("proxy-")
        || connection_headers.iter().any(|token| token == name)
}

fn filter_request_headers(headers: &HeaderMap) -> HeaderMap {
    let connection_headers = connection_tokens(headers);
    let mut filtered = HeaderMap::new();
    for (name, value) in headers.iter() {
        if stripped_request_header(name.as_str(), &connection_headers) {
            continue;
        }
        filtered.append(name.clone(), value.clone());
    }
    filtered
}

fn response_header_allowed(name: &str, connection_headers: &[String]) -> bool {
    !stripped_response_header(name, connection_headers)
}

fn response_is_sse(stream_requested: bool, headers: &HeaderMap) -> bool {
    match headers.get(CONTENT_TYPE).and_then(|value| value.to_str().ok()) {
        Some(content_type) => content_type
            .to_ascii_lowercase()
            .contains("text/event-stream"),
        None => stream_requested,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn header_map(pairs: &[(&str, &str)]) -> HeaderMap {
        let mut headers = HeaderMap::new();
        for (name, value) in pairs {
            headers.append(
                axum::http::HeaderName::from_bytes(name.as_bytes()).unwrap(),
                HeaderValue::from_str(value).unwrap(),
            );
        }
        headers
    }

    #[test]
    fn builds_upstream_url_from_base_and_path_without_v1_prefix() {
        assert_eq!(
            build_upstream_url("http://provider:9001/v1", "/v1/chat/completions", None).as_deref(),
            Some("http://provider:9001/v1/chat/completions")
        );
        assert_eq!(
            build_upstream_url("http://provider:9001/v1/", "/v1/chat/completions", None).as_deref(),
            Some("http://provider:9001/v1/chat/completions")
        );
        assert_eq!(
            build_upstream_url(
                "https://provider.example/api/v1",
                "/v1/chat/completions",
                Some("api-version=2024-01-01&x=1")
            )
            .as_deref(),
            Some("https://provider.example/api/v1/chat/completions?api-version=2024-01-01&x=1")
        );
        assert_eq!(
            build_upstream_url("http://provider:9001", "/v1/chat/completions", Some("")).as_deref(),
            Some("http://provider:9001/chat/completions")
        );
    }

    #[test]
    fn rejects_upstream_paths_outside_the_allowlist() {
        for path in [
            "/v1/embeddings",
            "/v1/responses/abc",
            "/v1/files",
            "/v1/../admin",
            "/v1/chat/completions/../../admin",
            "/v1/chat/completions/",
            "/v1//chat/completions",
            "/v1/%2e%2e/admin",
            "/v1/chat/completions%2f..%2f..%2fadmin",
            "/admin",
            "",
        ] {
            assert_eq!(
                build_upstream_url("http://provider:9001/v1", path, None),
                None,
                "path should be rejected: {path}"
            );
        }
    }

    #[test]
    fn rewrites_model_and_keeps_every_other_field() {
        let mut payload = json!({
            "model": "AGI",
            "messages": [{"role": "user", "content": "hi"}],
            "temperature": 0.3,
            "stream": true,
            "nested": {"a": [1, 2, 3]},
            "max_tokens": 128
        });
        let body = prepare_upstream_body(&mut payload, "model-a-1", "high").unwrap();
        let parsed: Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(parsed["model"], "model-a-1");
        assert_eq!(parsed["reasoning_effort"], "high");
        assert_eq!(parsed["messages"], json!([{"role": "user", "content": "hi"}]));
        assert_eq!(parsed["temperature"], 0.3);
        assert_eq!(parsed["stream"], true);
        assert_eq!(parsed["nested"], json!({"a": [1, 2, 3]}));
        assert_eq!(parsed["max_tokens"], 128);
        assert_eq!(parsed.as_object().unwrap().len(), 7);
    }

    #[test]
    fn sets_reasoning_effort_from_target_for_every_enabled_level() {
        for effort in ["minimal", "low", "medium", "high", "xhigh", "max"] {
            let mut payload = json!({"model": "AGI", "messages": []});
            let body = prepare_upstream_body(&mut payload, "model-a-1", effort).unwrap();
            let parsed: Value = serde_json::from_slice(&body).unwrap();
            assert_eq!(parsed["model"], "model-a-1");
            assert_eq!(parsed["reasoning_effort"], effort);
            assert_eq!(parsed["messages"], json!([]));
        }
    }

    #[test]
    fn overrides_caller_supplied_reasoning_effort() {
        let mut payload = json!({
            "model": "AGI",
            "reasoning_effort": "low",
            "messages": [{"role": "user", "content": "hi"}]
        });
        let body = prepare_upstream_body(&mut payload, "model-a-1", "high").unwrap();
        let parsed: Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(parsed["reasoning_effort"], "high");
        assert_eq!(parsed["messages"], json!([{"role": "user", "content": "hi"}]));
        assert_eq!(parsed.as_object().unwrap().len(), 3);
    }

    #[test]
    fn effort_off_removes_caller_supplied_reasoning_effort() {
        let mut payload = json!({
            "model": "AGI",
            "reasoning_effort": "low",
            "messages": [{"role": "user", "content": "hi"}],
            "temperature": 0.3
        });
        let body = prepare_upstream_body(&mut payload, "model-a-1", "off").unwrap();
        let parsed: Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(parsed["model"], "model-a-1");
        assert!(parsed.get("reasoning_effort").is_none());
        assert_eq!(parsed["messages"], json!([{"role": "user", "content": "hi"}]));
        assert_eq!(parsed["temperature"], 0.3);
        assert_eq!(parsed.as_object().unwrap().len(), 3);
    }

    #[test]
    fn effort_off_leaves_body_without_reasoning_effort_unchanged() {
        let mut payload = json!({"model": "AGI", "messages": [], "max_tokens": 64});
        let body = prepare_upstream_body(&mut payload, "model-b-1", "off").unwrap();
        let parsed: Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(parsed["model"], "model-b-1");
        assert!(parsed.get("reasoning_effort").is_none());
        assert_eq!(parsed["messages"], json!([]));
        assert_eq!(parsed["max_tokens"], 64);
        assert_eq!(parsed.as_object().unwrap().len(), 3);
    }

    #[test]
    fn strips_agent_token_and_hop_by_hop_request_headers() {
        let headers = header_map(&[
            ("authorization", "Bearer wr_agent.token"),
            ("host", "gateway:8081"),
            ("content-length", "42"),
            ("connection", "keep-alive, X-Connection-Only"),
            ("accept-encoding", "gzip, br"),
            ("transfer-encoding", "chunked"),
            ("keep-alive", "timeout=5"),
            ("upgrade", "websocket"),
            ("te", "trailers"),
            ("trailer", "x-checksum"),
            ("proxy-authorization", "Basic proxy"),
            ("proxy-connection", "keep-alive"),
            ("x-connection-only", "dropped"),
            ("content-type", "application/json"),
            ("accept", "text/event-stream"),
            ("x-custom-business", "keep-me"),
            ("x-multi", "one"),
            ("x-multi", "two"),
        ]);
        let filtered = filter_request_headers(&headers);
        for removed in [
            "authorization",
            "host",
            "content-length",
            "connection",
            "accept-encoding",
            "transfer-encoding",
            "keep-alive",
            "upgrade",
            "te",
            "trailer",
            "proxy-authorization",
            "proxy-connection",
            "x-connection-only",
        ] {
            assert!(!filtered.contains_key(removed), "kept {removed}");
        }
        assert_eq!(filtered.get("content-type").unwrap(), "application/json");
        assert_eq!(filtered.get("accept").unwrap(), "text/event-stream");
        assert_eq!(filtered.get("x-custom-business").unwrap(), "keep-me");
        let multi: Vec<&str> = filtered
            .get_all("x-multi")
            .iter()
            .map(|value| value.to_str().unwrap())
            .collect();
        assert_eq!(multi, vec!["one", "two"]);
        for value in filtered.values() {
            let text = value.to_str().unwrap_or_default();
            assert!(!text.contains("wr_agent.token"), "agent token leaked");
        }
    }

    #[test]
    fn strips_hop_by_hop_and_length_from_response_headers() {
        let connection_headers = vec!["x-hop".to_owned()];
        for removed in [
            "connection",
            "keep-alive",
            "proxy-authenticate",
            "proxy-authorization",
            "proxy-connection",
            "te",
            "trailer",
            "transfer-encoding",
            "upgrade",
            "content-length",
            "x-hop",
        ] {
            assert!(!response_header_allowed(removed, &connection_headers), "kept {removed}");
        }
        for kept in [
            "content-type",
            "x-request-id",
            "cache-control",
            "content-encoding",
            "x-ratelimit-remaining",
        ] {
            assert!(response_header_allowed(kept, &connection_headers), "dropped {kept}");
        }
    }

    #[test]
    fn detects_sse_from_response_content_type() {
        let sse = header_map(&[("content-type", "text/event-stream; charset=utf-8")]);
        let json_headers = header_map(&[("content-type", "application/json")]);
        let none = HeaderMap::new();
        assert!(response_is_sse(false, &sse));
        assert!(!response_is_sse(true, &json_headers));
        assert!(response_is_sse(true, &none));
        assert!(!response_is_sse(false, &none));
    }

    #[test]
    fn connection_tokens_are_parsed_across_values() {
        let headers = header_map(&[("connection", "keep-alive"), ("connection", "Upgrade, X-Foo")]);
        assert_eq!(
            connection_tokens(&headers),
            vec!["keep-alive", "upgrade", "x-foo"]
        );
    }

    #[test]
    fn json_error_body_uses_openai_shape() {
        let response = error_response(
            StatusCode::UNAUTHORIZED,
            "invalid api key",
            "authentication_error",
        );
        assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
        assert_eq!(
            response.headers().get(CONTENT_TYPE).unwrap(),
            "application/json"
        );
    }
}
