use crate::config::{PeakSchedule, TargetConfig};

include!("pricing_vectors_generated.rs");

const MS_PER_DAY: i64 = 86_400_000;
const MS_PER_MINUTE: i64 = 60_000;
const MINUTES_PER_DAY: u32 = 1_440;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct LocalTime {
    pub day: i64,
    pub minute_of_day: u32,
    pub weekday: u8,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct EffectivePrices {
    pub is_peak: bool,
    pub input_price_per_m: Option<f64>,
    pub output_price_per_m: Option<f64>,
    pub cache_creation_price_per_m: Option<f64>,
    pub cache_read_price_per_m: Option<f64>,
}

pub fn parse_clock_minutes(text: &str) -> Option<u32> {
    let bytes = text.as_bytes();
    if bytes.len() != 5 || bytes[2] != b':' {
        return None;
    }
    let hour = parse_two_digits(&bytes[0..2])?;
    let minute = parse_two_digits(&bytes[3..5])?;
    if hour == 24 && minute == 0 {
        return Some(MINUTES_PER_DAY);
    }
    if hour > 23 || minute > 59 {
        return None;
    }
    Some(hour * 60 + minute)
}

fn parse_two_digits(bytes: &[u8]) -> Option<u32> {
    if !bytes[0].is_ascii_digit() || !bytes[1].is_ascii_digit() {
        return None;
    }
    Some(u32::from(bytes[0] - b'0') * 10 + u32::from(bytes[1] - b'0'))
}

pub fn local_time(ts_ms: u64, utc_offset_minutes: i64) -> LocalTime {
    let local_ms = i128::from(ts_ms) + i128::from(utc_offset_minutes) * i128::from(MS_PER_MINUTE);
    let day = local_ms.div_euclid(i128::from(MS_PER_DAY));
    let remainder = local_ms - day * i128::from(MS_PER_DAY);
    let minute_of_day = (remainder / i128::from(MS_PER_MINUTE)) as u32;
    let weekday = (day + 4).rem_euclid(7) as u8;
    LocalTime {
        day: day as i64,
        minute_of_day,
        weekday,
    }
}

fn civil_from_days(days: i64) -> (i64, u32, u32) {
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let year = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = if month <= 2 { year + 1 } else { year };
    (year, month as u32, day as u32)
}

pub fn local_date_string(ts_ms: u64, utc_offset_minutes: i64) -> String {
    let (year, month, day) = civil_from_days(local_time(ts_ms, utc_offset_minutes).day);
    format!("{year:04}-{month:02}-{day:02}")
}

pub fn is_peak(schedule: &PeakSchedule, ts_ms: u64) -> bool {
    let local = local_time(ts_ms, schedule.utc_offset_minutes);
    if !schedule.weekdays.contains(&local.weekday) {
        return false;
    }
    if !schedule.holidays.is_empty() {
        let date = local_date_string(ts_ms, schedule.utc_offset_minutes);
        if schedule.holidays.iter().any(|holiday| holiday == &date) {
            return false;
        }
    }
    schedule.windows.iter().any(|window| {
        match (
            parse_clock_minutes(&window.start),
            parse_clock_minutes(&window.end),
        ) {
            (Some(start), Some(end)) => start <= local.minute_of_day && local.minute_of_day < end,
            _ => false,
        }
    })
}

pub fn effective_prices(target: &TargetConfig, ts_ms: u64) -> EffectivePrices {
    let is_peak = target
        .peak_schedule
        .as_ref()
        .is_some_and(|schedule| is_peak(schedule, ts_ms));
    if is_peak {
        EffectivePrices {
            is_peak: true,
            input_price_per_m: target.peak_input_price_per_m.or(target.input_price_per_m),
            output_price_per_m: target
                .peak_output_price_per_m
                .or(target.output_price_per_m),
            cache_creation_price_per_m: target
                .peak_cache_creation_price_per_m
                .or(target.cache_creation_price_per_m),
            cache_read_price_per_m: target
                .peak_cache_read_price_per_m
                .or(target.cache_read_price_per_m),
        }
    } else {
        EffectivePrices {
            is_peak: false,
            input_price_per_m: target.input_price_per_m,
            output_price_per_m: target.output_price_per_m,
            cache_creation_price_per_m: target.cache_creation_price_per_m,
            cache_read_price_per_m: target.cache_read_price_per_m,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::PeakWindow;
    use serde_json::Value;

    fn make_schedule(
        utc_offset_minutes: i64,
        weekdays: Vec<u8>,
        windows: Vec<(&str, &str)>,
        holidays: Vec<&str>,
    ) -> PeakSchedule {
        PeakSchedule {
            utc_offset_minutes,
            weekdays,
            windows: windows
                .into_iter()
                .map(|(start, end)| PeakWindow {
                    start: start.to_owned(),
                    end: end.to_owned(),
                })
                .collect(),
            holidays: holidays.into_iter().map(str::to_owned).collect(),
        }
    }

    fn deepseek_schedule() -> PeakSchedule {
        make_schedule(
            480,
            vec![1, 2, 3, 4, 5],
            vec![("09:00", "12:00"), ("14:00", "18:00")],
            vec!["2026-10-01"],
        )
    }

    fn utc(year: u32, month: u32, day: u32, hour: u32, minute: u32) -> u64 {
        let days = days_from_civil(year, month, day);
        let ms = i128::from(days) * i128::from(MS_PER_DAY)
            + i128::from(hour) * 3_600_000
            + i128::from(minute) * 60_000;
        ms as u64
    }

    fn days_from_civil(year: u32, month: u32, day: u32) -> i64 {
        let year = i64::from(year);
        let month = i64::from(month);
        let day = i64::from(day);
        let y = if month <= 2 { year - 1 } else { year };
        let era = if y >= 0 { y } else { y - 399 } / 400;
        let yoe = y - era * 400;
        let mp = if month > 2 { month - 3 } else { month + 9 };
        let doy = (153 * mp + 2) / 5 + day - 1;
        let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
        era * 146_097 + doe - 719_468
    }

    fn target_with_prices() -> TargetConfig {
        TargetConfig {
            id: 1,
            provider_id: Some(1),
            provider_name: "deepseek".to_owned(),
            base_url: "http://127.0.0.1:9001/v1".to_owned(),
            api_key: "sk-test-provider-a".to_owned(),
            upstream_model: "deepseek-flash".to_owned(),
            effort: "medium".to_owned(),
            weight: 100,
            enabled: true,
            input_price_per_m: Some(1.0),
            output_price_per_m: Some(4.0),
            cache_creation_price_per_m: Some(0.5),
            cache_read_price_per_m: Some(0.02),
            peak_input_price_per_m: Some(2.0),
            peak_output_price_per_m: Some(8.0),
            peak_cache_creation_price_per_m: None,
            peak_cache_read_price_per_m: Some(0.04),
            peak_schedule: Some(deepseek_schedule()),
            currency: Some("CNY".to_owned()),
            price_version: Some("deepseek-2026-12".to_owned()),
        }
    }

    #[test]
    fn local_time_uses_unix_epoch_thursday_and_civil_dates() {
        let epoch = local_time(0, 0);
        assert_eq!(epoch.day, 0);
        assert_eq!(epoch.weekday, 4);
        assert_eq!(epoch.minute_of_day, 0);
        assert_eq!(local_date_string(0, 0), "1970-01-01");
        let beijing = local_time(0, 480);
        assert_eq!(beijing.minute_of_day, 480);
        assert_eq!(beijing.weekday, 4);
        assert_eq!(local_date_string(0, 480), "1970-01-01");
        let behind = local_time(0, -720);
        assert_eq!(behind.day, -1);
        assert_eq!(behind.weekday, 3);
        assert_eq!(behind.minute_of_day, 720);
        assert_eq!(local_date_string(0, -720), "1969-12-31");
    }

    #[test]
    fn deepseek_schedule_boundaries_in_beijing_time() {
        let schedule = deepseek_schedule();
        assert!(is_peak(&schedule, utc(2026, 9, 28, 1, 0)));
        assert!(is_peak(&schedule, utc(2026, 9, 28, 3, 59)));
        assert!(!is_peak(&schedule, utc(2026, 9, 28, 4, 0)));
        assert!(!is_peak(&schedule, utc(2026, 9, 28, 5, 59)));
        assert!(is_peak(&schedule, utc(2026, 9, 28, 6, 0)));
        assert!(is_peak(&schedule, utc(2026, 9, 28, 9, 59)));
        assert!(!is_peak(&schedule, utc(2026, 9, 28, 10, 0)));
        assert!(!is_peak(&schedule, utc(2026, 9, 28, 0, 59)));
    }

    #[test]
    fn deepseek_schedule_treats_weekends_and_holidays_as_off_peak() {
        let schedule = deepseek_schedule();
        assert_eq!(local_time(utc(2026, 10, 3, 2, 0), 480).weekday, 6);
        assert!(!is_peak(&schedule, utc(2026, 10, 3, 2, 0)));
        assert!(!is_peak(&schedule, utc(2026, 10, 4, 2, 0)));
        assert_eq!(local_time(utc(2026, 10, 1, 2, 0), 480).weekday, 4);
        assert!(!is_peak(&schedule, utc(2026, 10, 1, 2, 0)));
        assert_eq!(local_date_string(utc(2026, 10, 1, 2, 0), 480), "2026-10-01");
        assert!(is_peak(&schedule, utc(2026, 10, 2, 2, 0)));
        assert!(is_peak(&schedule, utc(2026, 10, 5, 2, 0)));
    }

    #[test]
    fn window_of_24_minutes_ends_at_local_midnight() {
        let schedule = make_schedule(0, vec![0, 1, 2, 3, 4, 5, 6], vec![("22:00", "24:00")], vec![]);
        assert!(!is_peak(&schedule, utc(2026, 9, 28, 21, 59)));
        assert!(is_peak(&schedule, utc(2026, 9, 28, 22, 0)));
        assert!(is_peak(&schedule, utc(2026, 9, 28, 23, 59)));
        assert!(!is_peak(&schedule, utc(2026, 9, 29, 0, 0)));
        let full_day = make_schedule(480, vec![0, 1, 2, 3, 4, 5, 6], vec![("00:00", "24:00")], vec![]);
        assert!(is_peak(&full_day, utc(2026, 9, 28, 0, 0)));
        assert!(is_peak(&full_day, utc(2026, 9, 28, 23, 59)));
    }

    #[test]
    fn negative_offsets_roll_local_dates_and_weekdays() {
        let schedule = make_schedule(-300, vec![1], vec![("09:00", "10:00")], vec![]);
        assert!(is_peak(&schedule, utc(2026, 9, 28, 14, 0)));
        assert!(is_peak(&schedule, utc(2026, 9, 28, 14, 59)));
        assert!(!is_peak(&schedule, utc(2026, 9, 28, 15, 0)));
        assert!(!is_peak(&schedule, utc(2026, 9, 28, 13, 59)));
        let rollover = make_schedule(-300, vec![1], vec![("20:00", "22:00")], vec![]);
        assert_eq!(local_date_string(utc(2026, 9, 29, 2, 0), -300), "2026-09-28");
        assert!(is_peak(&rollover, utc(2026, 9, 29, 2, 0)));
        assert!(!is_peak(&rollover, utc(2026, 9, 29, 3, 0)));
        let holiday_local = make_schedule(-300, vec![1], vec![("20:00", "22:00")], vec!["2026-09-28"]);
        assert!(!is_peak(&holiday_local, utc(2026, 9, 29, 2, 0)));
        let positive_rollover = make_schedule(480, vec![2], vec![("00:00", "02:00")], vec![]);
        assert_eq!(local_date_string(utc(2026, 9, 28, 17, 0), 480), "2026-09-29");
        assert!(is_peak(&positive_rollover, utc(2026, 9, 28, 17, 0)));
        assert!(!is_peak(&positive_rollover, utc(2026, 9, 28, 18, 0)));
    }

    #[test]
    fn effective_prices_fall_back_per_dimension_during_peak() {
        let target = target_with_prices();
        let peak = effective_prices(&target, utc(2026, 9, 28, 2, 0));
        assert!(peak.is_peak);
        assert_eq!(peak.input_price_per_m, Some(2.0));
        assert_eq!(peak.output_price_per_m, Some(8.0));
        assert_eq!(peak.cache_creation_price_per_m, Some(0.5));
        assert_eq!(peak.cache_read_price_per_m, Some(0.04));
        let off = effective_prices(&target, utc(2026, 9, 28, 4, 0));
        assert!(!off.is_peak);
        assert_eq!(off.input_price_per_m, Some(1.0));
        assert_eq!(off.output_price_per_m, Some(4.0));
        assert_eq!(off.cache_creation_price_per_m, Some(0.5));
        assert_eq!(off.cache_read_price_per_m, Some(0.02));
        let holiday = effective_prices(&target, utc(2026, 10, 1, 2, 0));
        assert!(!holiday.is_peak);
        assert_eq!(holiday.input_price_per_m, Some(1.0));
        assert_eq!(holiday.output_price_per_m, Some(4.0));
    }

    #[test]
    fn peak_prices_without_schedule_never_apply() {
        let mut target = target_with_prices();
        target.peak_schedule = None;
        let effective = effective_prices(&target, utc(2026, 9, 28, 2, 0));
        assert!(!effective.is_peak);
        assert_eq!(effective.input_price_per_m, Some(1.0));
        assert_eq!(effective.output_price_per_m, Some(4.0));
        assert_eq!(effective.cache_creation_price_per_m, Some(0.5));
        assert_eq!(effective.cache_read_price_per_m, Some(0.02));
    }

    #[test]
    fn missing_prices_stay_null_per_dimension() {
        let mut target = target_with_prices();
        target.input_price_per_m = None;
        target.peak_input_price_per_m = Some(2.0);
        target.output_price_per_m = None;
        target.peak_output_price_per_m = None;
        target.cache_creation_price_per_m = None;
        target.cache_read_price_per_m = None;
        target.peak_cache_read_price_per_m = None;
        let peak = effective_prices(&target, utc(2026, 9, 28, 2, 0));
        assert!(peak.is_peak);
        assert_eq!(peak.input_price_per_m, Some(2.0));
        assert_eq!(peak.output_price_per_m, None);
        assert_eq!(peak.cache_creation_price_per_m, None);
        assert_eq!(peak.cache_read_price_per_m, None);
        let off = effective_prices(&target, utc(2026, 9, 28, 4, 0));
        assert!(!off.is_peak);
        assert_eq!(off.input_price_per_m, None);
        assert_eq!(off.output_price_per_m, None);
    }

    #[test]
    fn clock_parsing_accepts_contract_boundaries_only() {
        assert_eq!(parse_clock_minutes("00:00"), Some(0));
        assert_eq!(parse_clock_minutes("09:30"), Some(570));
        assert_eq!(parse_clock_minutes("23:59"), Some(1_439));
        assert_eq!(parse_clock_minutes("24:00"), Some(1_440));
        for invalid in ["24:01", "24:30", "9:00", "09:60", "09:00:00", "", "ab:cd", "09-00"] {
            assert_eq!(parse_clock_minutes(invalid), None, "value {invalid}");
        }
    }

    fn vector_price(target: &Value, key: &str) -> Option<f64> {
        target.get(key).and_then(Value::as_f64)
    }

    fn vector_target(target: &Value) -> TargetConfig {
        let peak_schedule = match target.get("peakSchedule") {
            Some(value) if !value.is_null() => {
                Some(serde_json::from_value::<PeakSchedule>(value.clone()).unwrap())
            }
            _ => None,
        };
        TargetConfig {
            id: 1,
            provider_id: None,
            provider_name: "provider-a".to_owned(),
            base_url: "http://127.0.0.1:9001/v1".to_owned(),
            api_key: "sk-test-provider-a".to_owned(),
            upstream_model: "model-a".to_owned(),
            effort: "high".to_owned(),
            weight: 100,
            enabled: true,
            input_price_per_m: vector_price(target, "inputPricePerM"),
            output_price_per_m: vector_price(target, "outputPricePerM"),
            cache_creation_price_per_m: vector_price(target, "cacheCreationPricePerM"),
            cache_read_price_per_m: vector_price(target, "cacheReadPricePerM"),
            peak_input_price_per_m: vector_price(target, "peakInputPricePerM"),
            peak_output_price_per_m: vector_price(target, "peakOutputPricePerM"),
            peak_cache_creation_price_per_m: vector_price(target, "peakCacheCreationPricePerM"),
            peak_cache_read_price_per_m: vector_price(target, "peakCacheReadPricePerM"),
            peak_schedule,
            currency: None,
            price_version: None,
        }
    }

    #[test]
    fn clock_vectors_match_shared_contract() {
        let vectors: Value = serde_json::from_str(PRICING_VECTORS_JSON).unwrap();
        let cases = vectors["clockVectors"].as_array().unwrap();
        assert!(!cases.is_empty());
        for case in cases {
            let text = case["text"].as_str().unwrap();
            let expected = case["minutes"].as_u64().map(|value| value as u32);
            assert_eq!(parse_clock_minutes(text), expected, "clock vector {text}");
        }
    }

    #[test]
    fn peak_vectors_match_shared_contract() {
        let vectors: Value = serde_json::from_str(PRICING_VECTORS_JSON).unwrap();
        let cases = vectors["peakVectors"].as_array().unwrap();
        assert!(!cases.is_empty());
        for case in cases {
            let label = case["label"].as_str().unwrap();
            let schedule: PeakSchedule = serde_json::from_value(case["schedule"].clone()).unwrap();
            let ts_ms = case["tsMs"].as_u64().unwrap();
            assert_eq!(
                is_peak(&schedule, ts_ms),
                case["isPeak"].as_bool().unwrap(),
                "peak vector {label}"
            );
        }
    }

    #[test]
    fn price_vectors_match_shared_contract() {
        let vectors: Value = serde_json::from_str(PRICING_VECTORS_JSON).unwrap();
        let cases = vectors["priceVectors"].as_array().unwrap();
        assert!(!cases.is_empty());
        for case in cases {
            let label = case["label"].as_str().unwrap();
            let target = vector_target(&case["target"]);
            let ts_ms = case["tsMs"].as_u64().unwrap();
            let effective = effective_prices(&target, ts_ms);
            let expected = &case["expected"];
            assert_eq!(
                effective.is_peak,
                expected["isPeak"].as_bool().unwrap(),
                "price vector {label} isPeak"
            );
            assert_eq!(
                effective.input_price_per_m,
                expected["inputPricePerM"].as_f64(),
                "price vector {label} inputPricePerM"
            );
            assert_eq!(
                effective.output_price_per_m,
                expected["outputPricePerM"].as_f64(),
                "price vector {label} outputPricePerM"
            );
            assert_eq!(
                effective.cache_creation_price_per_m,
                expected["cacheCreationPricePerM"].as_f64(),
                "price vector {label} cacheCreationPricePerM"
            );
            assert_eq!(
                effective.cache_read_price_per_m,
                expected["cacheReadPricePerM"].as_f64(),
                "price vector {label} cacheReadPricePerM"
            );
        }
    }
}
