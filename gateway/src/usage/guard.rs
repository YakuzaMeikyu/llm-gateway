use std::sync::Arc;
use std::time::{Instant, SystemTime, UNIX_EPOCH};

use uuid::Uuid;

use super::event::{PricePeriod, TokenUsage, UsageEvent, UsageSink, UsageStatus};
use crate::config::TargetConfig;
use crate::pricing::effective_prices;

pub(super) fn now_unix_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
}

fn elapsed_ms(started: Instant) -> u64 {
    started.elapsed().as_millis() as u64
}

pub struct UsageGuard {
    started: Instant,
    sink: Arc<dyn UsageSink>,
    emitted: bool,
    event_id: String,
    ts: u64,
    account_id: String,
    model_alias: Option<String>,
    provider_name: Option<String>,
    upstream_model: Option<String>,
    target_id: Option<u64>,
    routing_bucket: Option<u64>,
    input_price_per_m: Option<f64>,
    output_price_per_m: Option<f64>,
    cache_creation_price_per_m: Option<f64>,
    cache_read_price_per_m: Option<f64>,
    price_period: Option<PricePeriod>,
    currency: Option<String>,
    price_version: Option<String>,
    endpoint: String,
    stream: Option<bool>,
    status: UsageStatus,
    error: Option<String>,
    error_observed: bool,
    http_status: Option<u16>,
    prompt_tokens: Option<u64>,
    cache_creation_tokens: Option<u64>,
    cache_read_tokens: Option<u64>,
    completion_tokens: Option<u64>,
    total_tokens: Option<u64>,
    ttft_ms: Option<u64>,
    first_byte_recorded: bool,
}

impl UsageGuard {
    #[allow(clippy::too_many_arguments)]
    pub fn new(
        sink: Arc<dyn UsageSink>,
        started: Instant,
        account_id: &str,
        model_alias: Option<&str>,
        endpoint: &str,
        stream: Option<bool>,
        route: Option<&TargetConfig>,
        routing_bucket: Option<u64>,
    ) -> Self {
        let ts = now_unix_ms();
        let mut guard = Self {
            started,
            sink,
            emitted: false,
            event_id: Uuid::new_v4().to_string(),
            ts,
            account_id: account_id.to_owned(),
            model_alias: model_alias.map(str::to_owned),
            provider_name: None,
            upstream_model: None,
            target_id: None,
            routing_bucket: None,
            input_price_per_m: None,
            output_price_per_m: None,
            cache_creation_price_per_m: None,
            cache_read_price_per_m: None,
            price_period: None,
            currency: None,
            price_version: None,
            endpoint: endpoint.to_owned(),
            stream,
            status: UsageStatus::Ok,
            error: None,
            error_observed: false,
            http_status: None,
            prompt_tokens: None,
            cache_creation_tokens: None,
            cache_read_tokens: None,
            completion_tokens: None,
            total_tokens: None,
            ttft_ms: None,
            first_byte_recorded: false,
        };
        if let Some(target) = route {
            guard.provider_name = Some(target.provider_name.clone());
            guard.upstream_model = Some(target.upstream_model.clone());
            guard.target_id = Some(target.id);
            guard.routing_bucket = routing_bucket;
            let prices = effective_prices(target, ts);
            guard.input_price_per_m = prices.input_price_per_m;
            guard.output_price_per_m = prices.output_price_per_m;
            guard.cache_creation_price_per_m = prices.cache_creation_price_per_m;
            guard.cache_read_price_per_m = prices.cache_read_price_per_m;
            guard.price_period = Some(if prices.is_peak {
                PricePeriod::Peak
            } else {
                PricePeriod::OffPeak
            });
            guard.currency = target.currency.clone();
            guard.price_version = target.price_version.clone();
        }
        guard
    }

    pub fn set_http_status(&mut self, status: u16) {
        self.http_status = Some(status);
    }

    pub fn record_first_byte(&mut self) {
        if !self.first_byte_recorded {
            self.first_byte_recorded = true;
            self.ttft_ms = Some(elapsed_ms(self.started));
        }
    }

    pub fn record_error(&mut self, code: &str) {
        self.status = UsageStatus::Error;
        self.error_observed = true;
        if self.error.is_none() {
            self.error = Some(code.to_owned());
        }
    }

    pub fn set_tokens(&mut self, tokens: TokenUsage) {
        if tokens.prompt_tokens.is_some() {
            self.prompt_tokens = tokens.prompt_tokens;
        }
        if tokens.cache_creation_tokens.is_some() {
            self.cache_creation_tokens = tokens.cache_creation_tokens;
        }
        if tokens.cache_read_tokens.is_some() {
            self.cache_read_tokens = tokens.cache_read_tokens;
        }
        if tokens.completion_tokens.is_some() {
            self.completion_tokens = tokens.completion_tokens;
        }
        if tokens.total_tokens.is_some() {
            self.total_tokens = tokens.total_tokens;
        }
    }

    pub fn finish_ok(&mut self) {
        if !self.error_observed {
            self.status = UsageStatus::Ok;
        }
        self.emit_inner();
    }

    pub fn finish_with_error(&mut self, code: &str) {
        self.record_error(code);
        self.emit_inner();
    }

    pub fn emitted(&self) -> bool {
        self.emitted
    }

    fn emit_inner(&mut self) {
        if self.emitted {
            return;
        }
        self.emitted = true;
        let total_tokens = resolve_total_tokens(
            self.prompt_tokens,
            self.completion_tokens,
            self.total_tokens,
        );
        let event = UsageEvent {
            event_id: std::mem::take(&mut self.event_id),
            ts: self.ts,
            account_id: std::mem::take(&mut self.account_id),
            model_alias: self.model_alias.take(),
            provider_name: self.provider_name.take(),
            upstream_model: self.upstream_model.take(),
            target_id: self.target_id,
            routing_bucket: self.routing_bucket,
            status: self.status,
            http_status: self.http_status,
            prompt_tokens: self.prompt_tokens,
            cache_creation_tokens: self.cache_creation_tokens,
            cache_read_tokens: self.cache_read_tokens,
            completion_tokens: self.completion_tokens,
            total_tokens,
            input_price_per_m: self.input_price_per_m,
            output_price_per_m: self.output_price_per_m,
            cache_creation_price_per_m: self.cache_creation_price_per_m,
            cache_read_price_per_m: self.cache_read_price_per_m,
            price_period: self.price_period,
            currency: self.currency.take(),
            price_version: self.price_version.take(),
            duration_ms: elapsed_ms(self.started),
            ttft_ms: self.ttft_ms,
            error: self.error.take(),
            endpoint: std::mem::take(&mut self.endpoint),
            stream: self.stream,
        };
        match serde_json::to_string(&event) {
            Ok(json) => self.sink.emit(json),
            Err(_) => eprintln!("[gateway] failed to serialize usage event"),
        }
    }
}

impl Drop for UsageGuard {
    fn drop(&mut self) {
        if self.emitted {
            return;
        }
        if !self.error_observed {
            self.status = UsageStatus::Cancelled;
            self.prompt_tokens = None;
            self.cache_creation_tokens = None;
            self.cache_read_tokens = None;
            self.completion_tokens = None;
            self.total_tokens = None;
            if self.error.is_none() {
                self.error = Some("client_disconnected".to_owned());
            }
        }
        self.emit_inner();
    }
}

fn resolve_total_tokens(
    prompt_tokens: Option<u64>,
    completion_tokens: Option<u64>,
    upstream_total_tokens: Option<u64>,
) -> Option<u64> {
    match (prompt_tokens, completion_tokens) {
        (Some(prompt), Some(completion)) => Some(prompt.saturating_add(completion)),
        _ => upstream_total_tokens,
    }
}
