use serde_json::{Map, Value};

use super::event::TokenUsage;
use super::guard::UsageGuard;

const MAX_SSE_PENDING_BYTES: usize = 1024 * 1024;
const MAX_JSON_BODY_BYTES: usize = 16 * 1024 * 1024;

pub struct BodyParser {
    mode: ParserMode,
}

enum ParserMode {
    Sse { pending: Vec<u8>, overflow: bool },
    Json { buffer: Vec<u8>, overflow: bool },
}

impl BodyParser {
    pub fn new(sse: bool) -> Self {
        let mode = if sse {
            ParserMode::Sse {
                pending: Vec::new(),
                overflow: false,
            }
        } else {
            ParserMode::Json {
                buffer: Vec::new(),
                overflow: false,
            }
        };
        Self { mode }
    }

    pub fn feed(&mut self, chunk: &[u8], guard: &mut UsageGuard) {
        match &mut self.mode {
            ParserMode::Sse { pending, overflow } => {
                if *overflow {
                    return;
                }
                pending.extend_from_slice(chunk);
                let mut start = 0usize;
                while let Some(offset) = pending[start..].iter().position(|&byte| byte == b'\n') {
                    let end = start + offset;
                    let line = &pending[start..end];
                    let line = line.strip_suffix(b"\r").unwrap_or(line);
                    process_sse_line(line, guard);
                    start = end + 1;
                }
                if start > 0 {
                    pending.drain(..start);
                }
                if pending.len() > MAX_SSE_PENDING_BYTES {
                    pending.clear();
                    *overflow = true;
                }
            }
            ParserMode::Json { buffer, overflow } => {
                if *overflow {
                    return;
                }
                if buffer.len() + chunk.len() > MAX_JSON_BODY_BYTES {
                    *overflow = true;
                    buffer.clear();
                    return;
                }
                buffer.extend_from_slice(chunk);
            }
        }
    }

    pub fn finish(&mut self, guard: &mut UsageGuard) {
        match &mut self.mode {
            ParserMode::Sse { pending, overflow } => {
                if !*overflow && !pending.is_empty() {
                    let line = pending
                        .strip_suffix(b"\r")
                        .unwrap_or(pending.as_slice())
                        .to_vec();
                    process_sse_line(&line, guard);
                    pending.clear();
                }
            }
            ParserMode::Json { buffer, overflow } => {
                if !*overflow && !buffer.is_empty() {
                    if let Ok(value) = serde_json::from_slice::<serde_json::Value>(buffer) {
                        apply_json(&value, guard, false);
                    }
                }
            }
        }
    }
}

fn process_sse_line(line: &[u8], guard: &mut UsageGuard) {
    let Ok(text) = std::str::from_utf8(line) else {
        return;
    };
    let Some(rest) = text.strip_prefix("data:") else {
        return;
    };
    let data = rest.trim();
    if data.is_empty() || data == "[DONE]" {
        return;
    }
    if let Ok(value) = serde_json::from_str::<serde_json::Value>(data) {
        apply_json(&value, guard, true);
    }
}

fn numeric_field(usage: &Map<String, Value>, key: &str) -> Option<u64> {
    usage.get(key).and_then(Value::as_u64)
}

fn parse_token_usage(usage: &Map<String, Value>) -> TokenUsage {
    let cache_read_tokens = numeric_field(usage, "cache_read_input_tokens")
        .or_else(|| {
            usage
                .get("prompt_tokens_details")
                .and_then(Value::as_object)
                .and_then(|details| details.get("cached_tokens"))
                .and_then(Value::as_u64)
        })
        .or_else(|| numeric_field(usage, "prompt_cache_hit_tokens"));
    let cache_creation_tokens =
        numeric_field(usage, "cache_creation_input_tokens").or_else(|| {
            let creation = usage.get("cache_creation").and_then(Value::as_object)?;
            let mut total = 0u64;
            let mut found = false;
            for key in ["ephemeral_5m_input_tokens", "ephemeral_1h_input_tokens"] {
                if let Some(value) = numeric_field(creation, key) {
                    found = true;
                    total = total.saturating_add(value);
                }
            }
            found.then_some(total)
        });
    let completion_tokens = numeric_field(usage, "completion_tokens")
        .or_else(|| numeric_field(usage, "output_tokens"));
    let hit = numeric_field(usage, "prompt_cache_hit_tokens");
    let miss = numeric_field(usage, "prompt_cache_miss_tokens");
    let deepseek_total = match (hit, miss) {
        (Some(hit), Some(miss)) => Some(
            hit.saturating_add(miss)
                .saturating_add(cache_creation_tokens.unwrap_or(0)),
        ),
        _ => None,
    };
    let prompt_tokens = if let Some(prompt) = numeric_field(usage, "prompt_tokens") {
        if let Some(deepseek_total) = deepseek_total {
            Some(prompt.max(deepseek_total))
        } else {
            let cached = cache_creation_tokens
                .unwrap_or(0)
                .saturating_add(cache_read_tokens.unwrap_or(0));
            if cached > prompt {
                Some(prompt.saturating_add(cached))
            } else {
                Some(prompt)
            }
        }
    } else if let Some(input) = numeric_field(usage, "input_tokens") {
        Some(
            input
                .saturating_add(cache_creation_tokens.unwrap_or(0))
                .saturating_add(cache_read_tokens.unwrap_or(0)),
        )
    } else {
        deepseek_total
    };
    let total_tokens = numeric_field(usage, "total_tokens");
    TokenUsage {
        prompt_tokens,
        cache_creation_tokens,
        cache_read_tokens,
        completion_tokens,
        total_tokens,
    }
}

fn apply_json(value: &Value, guard: &mut UsageGuard, sse: bool) {
    let Some(object) = value.as_object() else {
        return;
    };
    if let Some(usage) = object.get("usage").and_then(Value::as_object) {
        guard.set_tokens(parse_token_usage(usage));
    }
    if let Some(error) = object.get("error") {
        if !error.is_null() {
            guard.record_error(if sse {
                "upstream_stream_error"
            } else {
                "upstream_response_error"
            });
        }
    }
}
