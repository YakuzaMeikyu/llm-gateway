use std::collections::HashSet;
use std::fmt;
use std::sync::Arc;
use std::time::{Duration, Instant};

use reqwest::Client;
use serde::Deserialize;
use tokio::sync::RwLock;

use crate::pricing::parse_clock_minutes;

include!("peak_schedule_contract_generated.rs");

const GATEWAY_TOKEN_HEADER: &str = "x-gateway-token";
const MAX_CONFIG_BYTES: usize = 8 * 1024 * 1024;
const CONFIG_FETCH_TIMEOUT: Duration = Duration::from_secs(5);
const WARN_INTERVAL: Duration = Duration::from_secs(30);
const EFFORT_LEVELS: [&str; 7] = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PeakSchedule {
    pub utc_offset_minutes: i64,
    pub weekdays: Vec<u8>,
    pub windows: Vec<PeakWindow>,
    #[serde(default)]
    pub holidays: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PeakWindow {
    pub start: String,
    pub end: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TargetConfig {
    pub id: u64,
    #[serde(default)]
    pub provider_id: Option<u64>,
    pub provider_name: String,
    pub base_url: String,
    pub api_key: String,
    pub upstream_model: String,
    pub effort: String,
    pub weight: u64,
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default)]
    pub input_price_per_m: Option<f64>,
    #[serde(default)]
    pub output_price_per_m: Option<f64>,
    #[serde(default)]
    pub cache_creation_price_per_m: Option<f64>,
    #[serde(default)]
    pub cache_read_price_per_m: Option<f64>,
    #[serde(default)]
    pub peak_input_price_per_m: Option<f64>,
    #[serde(default)]
    pub peak_output_price_per_m: Option<f64>,
    #[serde(default)]
    pub peak_cache_creation_price_per_m: Option<f64>,
    #[serde(default)]
    pub peak_cache_read_price_per_m: Option<f64>,
    #[serde(default)]
    pub peak_schedule: Option<PeakSchedule>,
    #[serde(default)]
    pub currency: Option<String>,
    #[serde(default)]
    pub price_version: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawSnapshot {
    version: u64,
    model: String,
    targets: Vec<TargetConfig>,
}

#[derive(Debug, Clone)]
pub struct Snapshot {
    pub version: u64,
    pub model: String,
    pub targets: Vec<TargetConfig>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SnapshotError {
    Syntax { line: usize, column: usize },
    Schema { line: usize, column: usize },
    Validation(&'static str),
}

impl SnapshotError {
    fn from_serde(error: serde_json::Error) -> Self {
        let line = error.line();
        let column = error.column();
        match error.classify() {
            serde_json::error::Category::Data => SnapshotError::Schema { line, column },
            _ => SnapshotError::Syntax { line, column },
        }
    }

    fn validation(message: &'static str) -> Self {
        SnapshotError::Validation(message)
    }
}

impl fmt::Display for SnapshotError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            SnapshotError::Syntax { line, column } => {
                write!(f, "invalid config JSON at line {line} column {column}")
            }
            SnapshotError::Schema { line, column } => {
                write!(f, "invalid config schema at line {line} column {column}")
            }
            SnapshotError::Validation(message) => write!(f, "invalid config value: {message}"),
        }
    }
}

impl std::error::Error for SnapshotError {}

fn validate_price(price: Option<f64>, message: &'static str) -> Result<(), SnapshotError> {
    if let Some(price) = price {
        if !price.is_finite() || price < 0.0 {
            return Err(SnapshotError::validation(message));
        }
    }
    Ok(())
}

fn is_leap_year(year: u32) -> bool {
    (year % 4 == 0 && year % 100 != 0) || year % 400 == 0
}

fn days_in_month(year: u32, month: u32) -> u32 {
    match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 if is_leap_year(year) => 29,
        2 => 28,
        _ => 0,
    }
}

fn parse_date_digits(bytes: &[u8]) -> Option<u32> {
    if bytes.iter().any(|byte| !byte.is_ascii_digit()) {
        return None;
    }
    let mut value = 0u32;
    for byte in bytes {
        value = value * 10 + u32::from(byte - b'0');
    }
    Some(value)
}

fn is_valid_holiday_date(text: &str) -> bool {
    let bytes = text.as_bytes();
    if bytes.len() != 10 || bytes[4] != b'-' || bytes[7] != b'-' {
        return false;
    }
    let Some(year) = parse_date_digits(&bytes[0..4]) else {
        return false;
    };
    let Some(month) = parse_date_digits(&bytes[5..7]) else {
        return false;
    };
    let Some(day) = parse_date_digits(&bytes[8..10]) else {
        return false;
    };
    if year == 0 || !(1..=12).contains(&month) {
        return false;
    }
    day >= 1 && day <= days_in_month(year, month)
}

fn validate_peak_schedule(schedule: &PeakSchedule) -> Result<(), SnapshotError> {
    if !(PEAK_SCHEDULE_UTC_OFFSET_MIN..=PEAK_SCHEDULE_UTC_OFFSET_MAX)
        .contains(&schedule.utc_offset_minutes)
    {
        return Err(SnapshotError::validation(
            "peakSchedule utcOffsetMinutes must be an integer between -720 and 840",
        ));
    }
    if schedule.weekdays.len() < PEAK_SCHEDULE_WEEKDAYS_MIN_ITEMS
        || schedule.weekdays.len() > PEAK_SCHEDULE_WEEKDAYS_MAX_ITEMS
    {
        return Err(SnapshotError::validation(
            "peakSchedule weekdays must contain 1 to 7 distinct weekdays",
        ));
    }
    let mut seen_weekdays = [false; 7];
    for weekday in &schedule.weekdays {
        if !(PEAK_SCHEDULE_WEEKDAYS_MIN_VALUE..=PEAK_SCHEDULE_WEEKDAYS_MAX_VALUE).contains(weekday)
            || seen_weekdays[*weekday as usize]
        {
            return Err(SnapshotError::validation(
                "peakSchedule weekdays must contain distinct integers between 0 and 6",
            ));
        }
        seen_weekdays[*weekday as usize] = true;
    }
    if schedule.windows.len() < PEAK_SCHEDULE_WINDOWS_MIN_ITEMS
        || schedule.windows.len() > PEAK_SCHEDULE_WINDOWS_MAX_ITEMS
    {
        return Err(SnapshotError::validation(
            "peakSchedule windows must contain 1 to 8 windows",
        ));
    }
    for window in &schedule.windows {
        let Some(start) = parse_clock_minutes(&window.start) else {
            return Err(SnapshotError::validation(
                "peakSchedule window start must be HH:MM between 00:00 and 23:59",
            ));
        };
        if start >= PEAK_SCHEDULE_WINDOWS_END_MAX_MINUTES {
            return Err(SnapshotError::validation(
                "peakSchedule window start must be HH:MM between 00:00 and 23:59",
            ));
        }
        let Some(end) = parse_clock_minutes(&window.end) else {
            return Err(SnapshotError::validation(
                "peakSchedule window end must be HH:MM between 00:01 and 24:00",
            ));
        };
        if start >= end {
            return Err(SnapshotError::validation(
                "peakSchedule window end must be later than start",
            ));
        }
    }
    if schedule.holidays.len() > PEAK_SCHEDULE_HOLIDAYS_MAX_ITEMS {
        return Err(SnapshotError::validation(
            "peakSchedule holidays must contain at most 366 dates",
        ));
    }
    let mut seen_holidays = HashSet::new();
    for holiday in &schedule.holidays {
        if !is_valid_holiday_date(holiday) {
            return Err(SnapshotError::validation(
                "peakSchedule holidays must be valid YYYY-MM-DD dates",
            ));
        }
        if !seen_holidays.insert(holiday.as_str()) {
            return Err(SnapshotError::validation(
                "peakSchedule holidays must not contain duplicate dates",
            ));
        }
    }
    Ok(())
}

fn validate_target(target: &TargetConfig) -> Result<(), SnapshotError> {
    if !EFFORT_LEVELS.contains(&target.effort.as_str()) {
        return Err(SnapshotError::validation(
            "target effort must be off, minimal, low, medium, high, xhigh, or max",
        ));
    }
    if !(target.base_url.starts_with("http://") || target.base_url.starts_with("https://")) {
        return Err(SnapshotError::validation(
            "target baseUrl must start with http:// or https://",
        ));
    }
    if target.upstream_model.is_empty() {
        return Err(SnapshotError::validation(
            "target upstreamModel must not be empty",
        ));
    }
    validate_price(
        target.input_price_per_m,
        "target inputPricePerM must be non-negative",
    )?;
    validate_price(
        target.output_price_per_m,
        "target outputPricePerM must be non-negative",
    )?;
    validate_price(
        target.cache_creation_price_per_m,
        "target cacheCreationPricePerM must be non-negative",
    )?;
    validate_price(
        target.cache_read_price_per_m,
        "target cacheReadPricePerM must be non-negative",
    )?;
    validate_price(
        target.peak_input_price_per_m,
        "target peakInputPricePerM must be non-negative",
    )?;
    validate_price(
        target.peak_output_price_per_m,
        "target peakOutputPricePerM must be non-negative",
    )?;
    validate_price(
        target.peak_cache_creation_price_per_m,
        "target peakCacheCreationPricePerM must be non-negative",
    )?;
    validate_price(
        target.peak_cache_read_price_per_m,
        "target peakCacheReadPricePerM must be non-negative",
    )?;
    if let Some(schedule) = &target.peak_schedule {
        validate_peak_schedule(schedule)?;
    }
    Ok(())
}

impl Snapshot {
    pub fn parse(bytes: &[u8]) -> Result<Self, SnapshotError> {
        let raw: RawSnapshot = serde_json::from_slice(bytes).map_err(SnapshotError::from_serde)?;
        if raw.model.is_empty() {
            return Err(SnapshotError::validation("model must not be empty"));
        }
        for target in &raw.targets {
            validate_target(target)?;
        }
        Ok(Snapshot {
            version: raw.version,
            model: raw.model,
            targets: raw.targets,
        })
    }
}

pub type ConfigStore = Arc<RwLock<Option<Arc<Snapshot>>>>;

pub fn new_store() -> ConfigStore {
    Arc::new(RwLock::new(None))
}

#[derive(Debug, PartialEq, Eq)]
pub enum PollError {
    Status(u16),
    Timeout,
    Connect,
    Request,
    TooLarge,
    Body,
    Parse(SnapshotError),
}

impl fmt::Display for PollError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            PollError::Status(status) => write!(f, "config endpoint returned HTTP {status}"),
            PollError::Timeout => write!(f, "config request timed out"),
            PollError::Connect => write!(f, "config endpoint unreachable"),
            PollError::Request => write!(f, "config request failed"),
            PollError::TooLarge => write!(f, "config payload too large"),
            PollError::Body => write!(f, "config response body failed"),
            PollError::Parse(error) => write!(f, "{error}"),
        }
    }
}

impl std::error::Error for PollError {}

pub async fn fetch_snapshot(
    client: &Client,
    config_url: &str,
    gateway_token: &str,
) -> Result<Snapshot, PollError> {
    let response = client
        .get(config_url)
        .header(GATEWAY_TOKEN_HEADER, gateway_token)
        .header(reqwest::header::ACCEPT, "application/json")
        .timeout(CONFIG_FETCH_TIMEOUT)
        .send()
        .await
        .map_err(|error| {
            if error.is_timeout() {
                PollError::Timeout
            } else if error.is_connect() {
                PollError::Connect
            } else {
                PollError::Request
            }
        })?;
    let status = response.status();
    if !status.is_success() {
        return Err(PollError::Status(status.as_u16()));
    }
    if let Some(length) = response.content_length() {
        if length > MAX_CONFIG_BYTES as u64 {
            return Err(PollError::TooLarge);
        }
    }
    let bytes = response.bytes().await.map_err(|_| PollError::Body)?;
    if bytes.len() > MAX_CONFIG_BYTES {
        return Err(PollError::TooLarge);
    }
    Snapshot::parse(&bytes).map_err(PollError::Parse)
}

pub async fn run_poller(
    store: ConfigStore,
    client: Client,
    config_url: String,
    gateway_token: String,
    poll_interval: Duration,
) {
    let mut last_warning: Option<Instant> = None;
    loop {
        match fetch_snapshot(&client, &config_url, &gateway_token).await {
            Ok(snapshot) => {
                let new_version = snapshot.version;
                let old_version = {
                    let mut guard = store.write().await;
                    let previous = guard.as_ref().map(|current| current.version);
                    *guard = Some(Arc::new(snapshot));
                    previous
                };
                if old_version != Some(new_version) {
                    eprintln!("[gateway] config loaded version={new_version}");
                }
                last_warning = None;
            }
            Err(error) => {
                let now = Instant::now();
                let should_warn = last_warning
                    .map(|last| now.duration_since(last) >= WARN_INTERVAL)
                    .unwrap_or(true);
                if should_warn {
                    let current = store.read().await.as_ref().map(|snapshot| snapshot.version);
                    match current {
                        Some(version) => eprintln!(
                            "[gateway] config poll failed, keeping version={version}: {error}"
                        ),
                        None => eprintln!("[gateway] config poll failed, no snapshot loaded: {error}"),
                    }
                    last_warning = Some(now);
                }
            }
        }
        tokio::time::sleep(poll_interval).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = r#"{
        "version": 3,
        "model": "AGI",
        "targets": [
            {
                "id": 1,
                "providerId": 1,
                "providerName": "provider-a",
                "baseUrl": "http://provider-a:9001/v1",
                "apiKey": "sk-test-provider-a",
                "upstreamModel": "model-a-1",
                "effort": "high",
                "weight": 50,
                "enabled": true,
                "inputPricePerM": 0.15,
                "outputPricePerM": 0.6,
                "cacheCreationPricePerM": 0.2,
                "cacheReadPricePerM": 0.03,
                "peakInputPricePerM": 2,
                "peakOutputPricePerM": 8,
                "peakCacheCreationPricePerM": null,
                "peakCacheReadPricePerM": 0.04,
                "peakSchedule": {
                    "utcOffsetMinutes": 480,
                    "weekdays": [1, 2, 3, 4, 5],
                    "windows": [{ "start": "09:00", "end": "12:00" }, { "start": "14:00", "end": "18:00" }],
                    "holidays": ["2026-01-01"]
                },
                "currency": "USD",
                "priceVersion": "v1"
            },
            {
                "id": 2,
                "providerId": 2,
                "providerName": "provider-b",
                "baseUrl": "https://provider-b.example/v1",
                "apiKey": "sk-test-provider-b",
                "upstreamModel": "model-b-1",
                "effort": "off",
                "weight": 50,
                "enabled": true
            }
        ]
    }"#;

    fn parse(value: &str) -> Result<Snapshot, SnapshotError> {
        Snapshot::parse(value.as_bytes())
    }

    fn target_json(effort: &str, base_url: &str, upstream_model: &str, extra: &str) -> String {
        format!(
            r#"{{"id": 1, "providerName": "p", "baseUrl": "{base_url}", "apiKey": "sk-test-provider-a", "upstreamModel": "{upstream_model}", "effort": "{effort}", "weight": 1, "enabled": true{extra}}}"#
        )
    }

    fn snapshot_with_target(target: &str) -> String {
        format!(r#"{{"version": 1, "model": "AGI", "targets": [{target}]}}"#)
    }

    #[test]
    fn parses_documented_snapshot() {
        let snapshot = parse(SAMPLE).unwrap();
        assert_eq!(snapshot.version, 3);
        assert_eq!(snapshot.model, "AGI");
        assert_eq!(snapshot.targets.len(), 2);
        let target = &snapshot.targets[0];
        assert_eq!(target.id, 1);
        assert_eq!(target.provider_id, Some(1));
        assert_eq!(target.provider_name, "provider-a");
        assert_eq!(target.base_url, "http://provider-a:9001/v1");
        assert_eq!(target.api_key, "sk-test-provider-a");
        assert_eq!(target.upstream_model, "model-a-1");
        assert_eq!(target.effort, "high");
        assert_eq!(target.weight, 50);
        assert!(target.enabled);
        assert_eq!(target.input_price_per_m, Some(0.15));
        assert_eq!(target.output_price_per_m, Some(0.6));
        assert_eq!(target.cache_creation_price_per_m, Some(0.2));
        assert_eq!(target.cache_read_price_per_m, Some(0.03));
        assert_eq!(target.peak_input_price_per_m, Some(2.0));
        assert_eq!(target.peak_output_price_per_m, Some(8.0));
        assert_eq!(target.peak_cache_creation_price_per_m, None);
        assert_eq!(target.peak_cache_read_price_per_m, Some(0.04));
        let schedule = target.peak_schedule.as_ref().unwrap();
        assert_eq!(schedule.utc_offset_minutes, 480);
        assert_eq!(schedule.weekdays, vec![1, 2, 3, 4, 5]);
        assert_eq!(
            schedule.windows,
            vec![
                PeakWindow {
                    start: "09:00".to_owned(),
                    end: "12:00".to_owned(),
                },
                PeakWindow {
                    start: "14:00".to_owned(),
                    end: "18:00".to_owned(),
                },
            ]
        );
        assert_eq!(schedule.holidays, vec!["2026-01-01"]);
        assert_eq!(target.currency.as_deref(), Some("USD"));
        assert_eq!(target.price_version.as_deref(), Some("v1"));
        let second = &snapshot.targets[1];
        assert_eq!(second.id, 2);
        assert_eq!(second.effort, "off");
        assert_eq!(second.currency, None);
        assert_eq!(second.price_version, None);
        assert_eq!(second.input_price_per_m, None);
        assert_eq!(second.peak_input_price_per_m, None);
        assert_eq!(second.peak_output_price_per_m, None);
        assert_eq!(second.peak_cache_creation_price_per_m, None);
        assert_eq!(second.peak_cache_read_price_per_m, None);
        assert!(second.peak_schedule.is_none());
    }

    #[test]
    fn accepts_empty_targets() {
        let snapshot = parse(r#"{"version": 1, "model": "AGI", "targets": []}"#).unwrap();
        assert_eq!(snapshot.version, 1);
        assert_eq!(snapshot.model, "AGI");
        assert!(snapshot.targets.is_empty());
    }

    #[test]
    fn accepts_same_provider_same_model_with_distinct_efforts() {
        let snapshot = parse(
            r#"{"version": 1, "model": "AGI", "targets": [
                {"id": 1, "providerId": 1, "providerName": "p", "baseUrl": "http://p/v1", "apiKey": "sk-test", "upstreamModel": "m", "effort": "low", "weight": 30, "enabled": true},
                {"id": 2, "providerId": 1, "providerName": "p", "baseUrl": "http://p/v1", "apiKey": "sk-test", "upstreamModel": "m", "effort": "high", "weight": 70, "enabled": true}
            ]}"#,
        )
        .unwrap();
        assert_eq!(snapshot.targets.len(), 2);
        assert_eq!(snapshot.targets[0].upstream_model, snapshot.targets[1].upstream_model);
        assert_eq!(snapshot.targets[0].effort, "low");
        assert_eq!(snapshot.targets[1].effort, "high");
    }

    #[test]
    fn accepts_every_effort_level() {
        for effort in ["off", "minimal", "low", "medium", "high", "xhigh", "max"] {
            let snapshot = parse(&snapshot_with_target(&format!(
                r#"{{"id": 1, "providerName": "p", "baseUrl": "http://p/v1", "apiKey": "sk-test", "upstreamModel": "m", "effort": "{effort}", "weight": 1, "enabled": true}}"#
            )))
            .unwrap();
            assert_eq!(snapshot.targets[0].effort, effort);
        }
    }

    #[test]
    fn preserves_disabled_targets() {
        let snapshot = parse(
            r#"{"version": 1, "model": "AGI", "targets": [
                {"id": 1, "providerName": "p", "baseUrl": "http://p/v1", "apiKey": "sk-test", "upstreamModel": "m", "effort": "low", "weight": 10, "enabled": false},
                {"id": 2, "providerName": "p", "baseUrl": "http://p/v1", "apiKey": "sk-test", "upstreamModel": "m", "effort": "high", "weight": 10, "enabled": true}
            ]}"#,
        )
        .unwrap();
        assert!(!snapshot.targets[0].enabled);
        assert!(snapshot.targets[1].enabled);
        assert_eq!(snapshot.targets[0].currency, None);
        assert_eq!(snapshot.targets[0].price_version, None);
        assert_eq!(snapshot.targets[0].input_price_per_m, None);
        assert_eq!(snapshot.targets[0].cache_creation_price_per_m, None);
        assert_eq!(snapshot.targets[0].cache_read_price_per_m, None);
    }

    #[test]
    fn accepts_null_prices() {
        let snapshot = parse(&snapshot_with_target(
            r#"{"id": 1, "providerName": "p", "baseUrl": "https://p/v1", "apiKey": "sk-test", "upstreamModel": "m", "effort": "medium", "weight": 1, "enabled": true, "inputPricePerM": null, "outputPricePerM": null, "cacheCreationPricePerM": null, "cacheReadPricePerM": null, "currency": "USD", "priceVersion": ""}"#,
        ))
        .unwrap();
        let target = &snapshot.targets[0];
        assert_eq!(target.input_price_per_m, None);
        assert_eq!(target.output_price_per_m, None);
        assert_eq!(target.cache_creation_price_per_m, None);
        assert_eq!(target.cache_read_price_per_m, None);
        assert_eq!(target.price_version.as_deref(), Some(""));
    }

    #[test]
    fn accepts_zero_cache_prices() {
        let snapshot = parse(&snapshot_with_target(
            r#"{"id": 1, "providerName": "p", "baseUrl": "https://p/v1", "apiKey": "sk-test", "upstreamModel": "m", "effort": "max", "weight": 1, "enabled": true, "cacheCreationPricePerM": 0, "cacheReadPricePerM": 0}"#,
        ))
        .unwrap();
        let target = &snapshot.targets[0];
        assert_eq!(target.cache_creation_price_per_m, Some(0.0));
        assert_eq!(target.cache_read_price_per_m, Some(0.0));
    }

    #[test]
    fn rejects_malformed_json() {
        assert!(matches!(parse("{not json"), Err(SnapshotError::Syntax { .. })));
        assert!(matches!(parse(""), Err(SnapshotError::Syntax { .. })));
    }

    #[test]
    fn rejects_legacy_snapshot_shape() {
        let legacy = r#"{"version": 3, "defaultAlias": "default", "models": [{"alias": "default", "enabled": true, "targets": []}]}"#;
        assert!(matches!(parse(legacy), Err(SnapshotError::Schema { .. })));
    }

    #[test]
    fn rejects_schema_errors_without_leaking_values() {
        let cases = [
            r#"{}"#,
            r#"{"version": 1}"#,
            r#"{"version": 1, "model": "AGI"}"#,
            r#"{"version": "3", "model": "AGI", "targets": []}"#,
            r#"{"version": 1, "model": 424242, "targets": []}"#,
            r#"{"version": 1, "model": "AGI", "targets": {}}"#,
            r#"{"version": 1, "model": "AGI", "targets": [{"id": 1, "providerName": "p", "baseUrl": "http://p/v1", "apiKey": 987654321, "upstreamModel": "m", "effort": "high", "weight": 1, "enabled": true}]}"#,
            r#"{"version": 1, "model": "AGI", "targets": [{"id": 1, "providerName": "p", "baseUrl": "http://p/v1", "apiKey": "sk-test-provider-a", "upstreamModel": "m", "weight": 1, "enabled": true}]}"#,
            r#"{"version": 1, "model": "AGI", "targets": [{"id": 1, "providerName": "p", "baseUrl": "http://p/v1", "apiKey": "sk-test-provider-a", "upstreamModel": "m", "effort": "high", "weight": -1, "enabled": true}]}"#,
        ];
        for case in cases {
            let error = parse(case).unwrap_err();
            assert!(matches!(error, SnapshotError::Schema { .. }), "case {case}: {error:?}");
            let text = error.to_string();
            assert!(!text.contains("987654321"), "{text}");
            assert!(!text.contains("sk-"), "{text}");
            assert!(!text.contains("424242"), "{text}");
        }
    }

    #[test]
    fn rejects_invalid_values() {
        let cases = [
            r#"{"version": 1, "model": "", "targets": []}"#.to_owned(),
            snapshot_with_target(&target_json("extreme", "http://p/v1", "m", "")),
            snapshot_with_target(&target_json("HIGH", "http://p/v1", "m", "")),
            snapshot_with_target(&target_json("", "http://p/v1", "m", "")),
            snapshot_with_target(&target_json("high", "provider-a:9001", "m", "")),
            snapshot_with_target(&target_json("high", "ftp://p/v1", "m", "")),
            snapshot_with_target(&target_json("high", "http://p/v1", "", "")),
            snapshot_with_target(&target_json(
                "high",
                "http://p/v1",
                "m",
                r#", "inputPricePerM": -0.01"#,
            )),
            snapshot_with_target(&target_json(
                "high",
                "http://p/v1",
                "m",
                r#", "outputPricePerM": -1"#,
            )),
            snapshot_with_target(&target_json(
                "high",
                "http://p/v1",
                "m",
                r#", "cacheCreationPricePerM": -0.01"#,
            )),
            snapshot_with_target(&target_json(
                "high",
                "http://p/v1",
                "m",
                r#", "cacheReadPricePerM": -2"#,
            )),
        ];
        for case in cases {
            let error = parse(&case).unwrap_err();
            assert!(matches!(error, SnapshotError::Validation(_)), "case {case}: {error:?}");
            let text = error.to_string();
            assert!(!text.contains("sk-"), "{text}");
            assert!(!text.contains("extreme"), "{text}");
            assert!(!text.contains("HIGH"), "{text}");
            assert!(!text.contains("ftp"), "{text}");
        }
    }

    const DEEPSEEK_SCHEDULE: &str = r#"{"utcOffsetMinutes": 480, "weekdays": [1, 2, 3, 4, 5], "windows": [{"start": "09:00", "end": "12:00"}, {"start": "14:00", "end": "18:00"}], "holidays": ["2026-01-01"]}"#;

    fn target_with_schedule(schedule: &str) -> String {
        target_json(
            "high",
            "http://p/v1",
            "m",
            &format!(r#", "peakSchedule": {schedule}"#),
        )
    }

    fn valid_holiday_dates(count: usize) -> String {
        let mut dates = Vec::new();
        let mut year = 2024u32;
        let mut month = 1u32;
        let mut day = 1u32;
        while dates.len() < count {
            dates.push(format!("\"{year:04}-{month:02}-{day:02}\""));
            day += 1;
            if day > days_in_month(year, month) {
                day = 1;
                month += 1;
                if month > 12 {
                    month = 1;
                    year += 1;
                }
            }
        }
        dates.join(", ")
    }

    #[test]
    fn parses_peak_prices_and_schedule() {
        let target = target_json(
            "high",
            "http://p/v1",
            "m",
            &format!(
                r#", "peakInputPricePerM": 2, "peakOutputPricePerM": 8, "peakCacheCreationPricePerM": 0.2, "peakCacheReadPricePerM": 0.04, "peakSchedule": {DEEPSEEK_SCHEDULE}"#
            ),
        );
        let snapshot = parse(&snapshot_with_target(&target)).unwrap();
        let target = &snapshot.targets[0];
        assert_eq!(target.peak_input_price_per_m, Some(2.0));
        assert_eq!(target.peak_output_price_per_m, Some(8.0));
        assert_eq!(target.peak_cache_creation_price_per_m, Some(0.2));
        assert_eq!(target.peak_cache_read_price_per_m, Some(0.04));
        let schedule = target.peak_schedule.as_ref().unwrap();
        assert_eq!(schedule.utc_offset_minutes, 480);
        assert_eq!(schedule.weekdays, vec![1, 2, 3, 4, 5]);
        assert_eq!(schedule.windows.len(), 2);
        assert_eq!(schedule.holidays, vec!["2026-01-01"]);
    }

    #[test]
    fn accepts_legacy_target_without_peak_fields() {
        let snapshot = parse(&snapshot_with_target(&target_json(
            "high",
            "http://p/v1",
            "m",
            "",
        )))
        .unwrap();
        let target = &snapshot.targets[0];
        assert_eq!(target.peak_input_price_per_m, None);
        assert_eq!(target.peak_output_price_per_m, None);
        assert_eq!(target.peak_cache_creation_price_per_m, None);
        assert_eq!(target.peak_cache_read_price_per_m, None);
        assert!(target.peak_schedule.is_none());
    }

    #[test]
    fn accepts_peak_schedule_boundaries() {
        let cases = [
            r#"{"utcOffsetMinutes": -720, "weekdays": [0], "windows": [{"start": "00:00", "end": "24:00"}]}"#,
            r#"{"utcOffsetMinutes": 840, "weekdays": [0, 1, 2, 3, 4, 5, 6], "windows": [{"start": "00:00", "end": "00:01"}, {"start": "01:00", "end": "02:00"}, {"start": "03:00", "end": "04:00"}, {"start": "05:00", "end": "06:00"}, {"start": "07:00", "end": "08:00"}, {"start": "09:00", "end": "10:00"}, {"start": "11:00", "end": "12:00"}, {"start": "23:59", "end": "24:00"}]}"#,
            r#"{"utcOffsetMinutes": 0, "weekdays": [6, 1], "windows": [{"start": "09:00", "end": "18:00"}], "holidays": ["2024-02-29", "2000-02-29", "2026-12-31"]}"#,
        ];
        for case in cases {
            let snapshot = parse(&snapshot_with_target(&target_with_schedule(case))).unwrap();
            let target = &snapshot.targets[0];
            assert!(target.peak_schedule.is_some(), "case {case}");
            assert_eq!(target.peak_input_price_per_m, None);
            assert_eq!(target.peak_output_price_per_m, None);
            assert_eq!(target.peak_cache_creation_price_per_m, None);
            assert_eq!(target.peak_cache_read_price_per_m, None);
        }
        let schedule = parse(&snapshot_with_target(&target_with_schedule(&format!(
            r#"{{"utcOffsetMinutes": 480, "weekdays": [1], "windows": [{{"start": "09:00", "end": "10:00"}}], "holidays": [{}]}}"#,
            valid_holiday_dates(366)
        ))))
        .unwrap()
        .targets[0]
            .peak_schedule
            .clone()
            .unwrap();
        assert_eq!(schedule.holidays.len(), 366);
    }

    #[test]
    fn rejects_invalid_peak_prices() {
        let cases = [
            r#", "peakInputPricePerM": -0.01"#,
            r#", "peakOutputPricePerM": -1"#,
            r#", "peakCacheCreationPricePerM": -0.01"#,
            r#", "peakCacheReadPricePerM": -2"#,
        ];
        for extra in cases {
            let target = target_json("high", "http://p/v1", "m", extra);
            let error = parse(&snapshot_with_target(&target)).unwrap_err();
            assert!(
                matches!(error, SnapshotError::Validation(_)),
                "case {extra}: {error:?}"
            );
            let text = error.to_string();
            assert!(text.contains("peak"), "{text}");
            assert!(!text.contains("-0.01"), "{text}");
            assert!(!text.contains("-2"), "{text}");
        }
    }

    #[test]
    fn rejects_invalid_peak_schedule_values() {
        let cases = [
            r#"{"utcOffsetMinutes": -721, "weekdays": [1], "windows": [{"start": "09:00", "end": "10:00"}]}"#.to_owned(),
            r#"{"utcOffsetMinutes": 841, "weekdays": [1], "windows": [{"start": "09:00", "end": "10:00"}]}"#.to_owned(),
            r#"{"utcOffsetMinutes": 480, "weekdays": [], "windows": [{"start": "09:00", "end": "10:00"}]}"#.to_owned(),
            r#"{"utcOffsetMinutes": 480, "weekdays": [7], "windows": [{"start": "09:00", "end": "10:00"}]}"#.to_owned(),
            r#"{"utcOffsetMinutes": 480, "weekdays": [1, 1], "windows": [{"start": "09:00", "end": "10:00"}]}"#.to_owned(),
            r#"{"utcOffsetMinutes": 480, "weekdays": [0, 1, 2, 3, 4, 5, 6, 1], "windows": [{"start": "09:00", "end": "10:00"}]}"#.to_owned(),
            r#"{"utcOffsetMinutes": 480, "weekdays": [1], "windows": []}"#.to_owned(),
            r#"{"utcOffsetMinutes": 480, "weekdays": [1], "windows": [{"start": "00:00", "end": "01:00"}, {"start": "01:00", "end": "02:00"}, {"start": "02:00", "end": "03:00"}, {"start": "03:00", "end": "04:00"}, {"start": "04:00", "end": "05:00"}, {"start": "05:00", "end": "06:00"}, {"start": "06:00", "end": "07:00"}, {"start": "07:00", "end": "08:00"}, {"start": "08:00", "end": "09:00"}]}"#.to_owned(),
            r#"{"utcOffsetMinutes": 480, "weekdays": [1], "windows": [{"start": "24:00", "end": "24:00"}]}"#.to_owned(),
            r#"{"utcOffsetMinutes": 480, "weekdays": [1], "windows": [{"start": "9:00", "end": "10:00"}]}"#.to_owned(),
            r#"{"utcOffsetMinutes": 480, "weekdays": [1], "windows": [{"start": "09:60", "end": "10:00"}]}"#.to_owned(),
            r#"{"utcOffsetMinutes": 480, "weekdays": [1], "windows": [{"start": "09:00", "end": "24:01"}]}"#.to_owned(),
            r#"{"utcOffsetMinutes": 480, "weekdays": [1], "windows": [{"start": "09:00", "end": "09:00"}]}"#.to_owned(),
            r#"{"utcOffsetMinutes": 480, "weekdays": [1], "windows": [{"start": "10:00", "end": "09:00"}]}"#.to_owned(),
            r#"{"utcOffsetMinutes": 480, "weekdays": [1], "windows": [{"start": "09:00", "end": "10:00"}], "holidays": ["2026-02-30"]}"#.to_owned(),
            r#"{"utcOffsetMinutes": 480, "weekdays": [1], "windows": [{"start": "09:00", "end": "10:00"}], "holidays": ["2025-02-29"]}"#.to_owned(),
            r#"{"utcOffsetMinutes": 480, "weekdays": [1], "windows": [{"start": "09:00", "end": "10:00"}], "holidays": ["2100-02-29"]}"#.to_owned(),
            r#"{"utcOffsetMinutes": 480, "weekdays": [1], "windows": [{"start": "09:00", "end": "10:00"}], "holidays": ["2026-13-01"]}"#.to_owned(),
            r#"{"utcOffsetMinutes": 480, "weekdays": [1], "windows": [{"start": "09:00", "end": "10:00"}], "holidays": ["2026-00-10"]}"#.to_owned(),
            r#"{"utcOffsetMinutes": 480, "weekdays": [1], "windows": [{"start": "09:00", "end": "10:00"}], "holidays": ["2026-04-31"]}"#.to_owned(),
            r#"{"utcOffsetMinutes": 480, "weekdays": [1], "windows": [{"start": "09:00", "end": "10:00"}], "holidays": ["2026-1-01"]}"#.to_owned(),
            r#"{"utcOffsetMinutes": 480, "weekdays": [1], "windows": [{"start": "09:00", "end": "10:00"}], "holidays": ["2026-01-1"]}"#.to_owned(),
            r#"{"utcOffsetMinutes": 480, "weekdays": [1], "windows": [{"start": "09:00", "end": "10:00"}], "holidays": ["0000-01-01"]}"#.to_owned(),
            r#"{"utcOffsetMinutes": 480, "weekdays": [1], "windows": [{"start": "09:00", "end": "10:00"}], "holidays": ["2026-01-01", "2026-01-01"]}"#.to_owned(),
            format!(
                r#"{{"utcOffsetMinutes": 480, "weekdays": [1], "windows": [{{"start": "09:00", "end": "10:00"}}], "holidays": [{}]}}"#,
                valid_holiday_dates(367)
            ),
        ];
        for case in cases {
            let error = parse(&snapshot_with_target(&target_with_schedule(&case))).unwrap_err();
            assert!(
                matches!(error, SnapshotError::Validation(_)),
                "case {case}: {error:?}"
            );
            let text = error.to_string();
            assert!(text.starts_with("invalid config value:"), "{text}");
            assert!(!text.contains("999999"), "{text}");
        }
    }

    #[test]
    fn rejects_peak_schedule_schema_errors_without_leaking_values() {
        let cases = [
            r#"{"utcOffsetMinutes": "480", "weekdays": [1], "windows": [{"start": "09:00", "end": "10:00"}]}"#,
            r#"{"utcOffsetMinutes": 480.5, "weekdays": [1], "windows": [{"start": "09:00", "end": "10:00"}]}"#,
            r#"{"weekdays": [1], "windows": [{"start": "09:00", "end": "10:00"}]}"#,
            r#"{"utcOffsetMinutes": 480, "weekdays": ["1"], "windows": [{"start": "09:00", "end": "10:00"}]}"#,
            r#"{"utcOffsetMinutes": 480, "weekdays": [1], "windows": [{"start": 9, "end": "10:00"}]}"#,
            r#"{"utcOffsetMinutes": 480, "weekdays": [1]}"#,
            r#"{"utcOffsetMinutes": 480, "weekdays": [1], "windows": [{"start": "09:00", "end": "10:00"}], "holidays": "2026-01-01"}"#,
            r#"[]"#,
        ];
        for case in cases {
            let error = parse(&snapshot_with_target(&target_with_schedule(case))).unwrap_err();
            assert!(
                matches!(error, SnapshotError::Schema { .. }),
                "case {case}: {error:?}"
            );
            let text = error.to_string();
            assert!(!text.contains("480"), "{text}");
            assert!(!text.contains("2026-01-01"), "{text}");
        }
    }

    #[test]
    fn schedule_validation_matches_shared_contract_vectors() {
        let vectors: serde_json::Value =
            serde_json::from_str(crate::pricing::PRICING_VECTORS_JSON).unwrap();
        let cases = vectors["scheduleValidationVectors"].as_array().unwrap();
        assert!(!cases.is_empty());
        for case in cases {
            let label = case["label"].as_str().unwrap();
            let parsed = serde_json::from_value::<PeakSchedule>(case["schedule"].clone());
            let actual = match parsed {
                Ok(schedule) => validate_peak_schedule(&schedule).is_ok(),
                Err(_) => false,
            };
            assert_eq!(
                actual,
                case["valid"].as_bool().unwrap(),
                "schedule vector {label}"
            );
        }
    }
}
