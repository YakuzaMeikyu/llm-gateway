use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum UsageStatus {
    Ok,
    Error,
    Cancelled,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum PricePeriod {
    Peak,
    OffPeak,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageEvent {
    pub event_id: String,
    pub ts: u64,
    pub account_id: String,
    pub model_alias: Option<String>,
    pub provider_name: Option<String>,
    pub upstream_model: Option<String>,
    pub target_id: Option<u64>,
    pub routing_bucket: Option<u64>,
    pub status: UsageStatus,
    pub http_status: Option<u16>,
    pub prompt_tokens: Option<u64>,
    pub cache_creation_tokens: Option<u64>,
    pub cache_read_tokens: Option<u64>,
    pub completion_tokens: Option<u64>,
    pub total_tokens: Option<u64>,
    pub input_price_per_m: Option<f64>,
    pub output_price_per_m: Option<f64>,
    pub cache_creation_price_per_m: Option<f64>,
    pub cache_read_price_per_m: Option<f64>,
    pub price_period: Option<PricePeriod>,
    pub currency: Option<String>,
    pub price_version: Option<String>,
    pub duration_ms: u64,
    pub ttft_ms: Option<u64>,
    pub error: Option<String>,
    pub endpoint: String,
    pub stream: Option<bool>,
}

pub const USAGE_EVENT_FIELDS: &[&str] = &["eventId", "ts", "accountId", "modelAlias", "providerName", "upstreamModel", "targetId", "routingBucket", "status", "httpStatus", "promptTokens", "cacheCreationTokens", "cacheReadTokens", "completionTokens", "totalTokens", "inputPricePerM", "outputPricePerM", "cacheCreationPricePerM", "cacheReadPricePerM", "pricePeriod", "currency", "priceVersion", "durationMs", "ttftMs", "error", "endpoint", "stream"];
