include!("../usage_event_generated.rs");

pub trait UsageSink: Send + Sync {
    fn emit(&self, event_json: String);
}

#[derive(Debug, Default)]
pub struct NoopSink;

impl UsageSink for NoopSink {
    fn emit(&self, _event_json: String) {}
}

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct TokenUsage {
    pub prompt_tokens: Option<u64>,
    pub cache_creation_tokens: Option<u64>,
    pub cache_read_tokens: Option<u64>,
    pub completion_tokens: Option<u64>,
    pub total_tokens: Option<u64>,
}
