    use std::sync::{Arc, Mutex};
    use std::time::{Duration, Instant};

    use bytes::Bytes;
    use futures_util::StreamExt;
    use serde_json::Value;

    use super::guard::now_unix_ms;
    use super::stream::UpstreamByteStream;
    use super::{
        BodyParser, BoxError, ParsedStream, PricePeriod, RedisSink, TokenUsage, UsageEvent,
        UsageGuard, UsageSink, UsageStatus, USAGE_EVENT_FIELDS,
    };
    use crate::config::{PeakSchedule, PeakWindow, TargetConfig};
    use crate::pricing::local_date_string;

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
        fn events(&self) -> Vec<Value> {
            self.events
                .lock()
                .unwrap()
                .iter()
                .map(|raw| serde_json::from_str(raw).unwrap())
                .collect()
        }
    }

    fn target() -> TargetConfig {
        TargetConfig {
            id: 7,
            provider_id: Some(3),
            provider_name: "provider-a".to_owned(),
            base_url: "http://127.0.0.1:9001/v1".to_owned(),
            api_key: "sk-test-provider-a".to_owned(),
            upstream_model: "model-a-1".to_owned(),
            effort: "high".to_owned(),
            weight: 50,
            enabled: true,
            input_price_per_m: Some(0.15),
            output_price_per_m: Some(0.6),
            cache_creation_price_per_m: Some(0.2),
            cache_read_price_per_m: Some(0.03),
            peak_input_price_per_m: Some(2.0),
            peak_output_price_per_m: Some(8.0),
            peak_cache_creation_price_per_m: None,
            peak_cache_read_price_per_m: Some(0.04),
            peak_schedule: None,
            currency: Some("USD".to_owned()),
            price_version: Some("v1".to_owned()),
        }
    }

    fn full_day_schedule(holidays: Vec<String>) -> PeakSchedule {
        PeakSchedule {
            utc_offset_minutes: 0,
            weekdays: vec![0, 1, 2, 3, 4, 5, 6],
            windows: vec![PeakWindow {
                start: "00:00".to_owned(),
                end: "24:00".to_owned(),
            }],
            holidays,
        }
    }

    fn always_peak_target() -> TargetConfig {
        let mut target = target();
        target.peak_schedule = Some(full_day_schedule(Vec::new()));
        target
    }

    fn always_holiday_target() -> TargetConfig {
        let now = now_unix_ms();
        let day_ms = 86_400_000u64;
        let holidays = vec![
            local_date_string(now.saturating_sub(day_ms), 0),
            local_date_string(now, 0),
            local_date_string(now.saturating_add(day_ms), 0),
        ];
        let mut target = target();
        target.peak_schedule = Some(full_day_schedule(holidays));
        target
    }

    fn tokens(
        prompt: Option<u64>,
        cache_creation: Option<u64>,
        cache_read: Option<u64>,
        completion: Option<u64>,
        total: Option<u64>,
    ) -> TokenUsage {
        TokenUsage {
            prompt_tokens: prompt,
            cache_creation_tokens: cache_creation,
            cache_read_tokens: cache_read,
            completion_tokens: completion,
            total_tokens: total,
        }
    }

    fn guard_with(
        sink: Arc<RecordingSink>,
        stream: Option<bool>,
        route: Option<&TargetConfig>,
        bucket: Option<u64>,
    ) -> UsageGuard {
        UsageGuard::new(
            sink,
            Instant::now(),
            "u0001",
            Some("AGI"),
            "/v1/chat/completions",
            stream,
            route,
            bucket,
        )
    }

    fn parse_json_usage(body: &str, route: Option<&TargetConfig>) -> Value {
        let sink = Arc::new(RecordingSink::default());
        let mut guard = guard_with(sink.clone(), Some(false), route, Some(1));
        guard.set_http_status(200);
        let mut parser = BodyParser::new(false);
        parser.feed(body.as_bytes(), &mut guard);
        parser.finish(&mut guard);
        guard.finish_ok();
        let events = sink.events();
        assert_eq!(events.len(), 1);
        events[0].clone()
    }

    fn assert_tokens(
        event: &Value,
        prompt: Option<u64>,
        cache_creation: Option<u64>,
        cache_read: Option<u64>,
        completion: Option<u64>,
        total: Option<u64>,
    ) {
        for (field, expected) in [
            ("promptTokens", prompt),
            ("cacheCreationTokens", cache_creation),
            ("cacheReadTokens", cache_read),
            ("completionTokens", completion),
            ("totalTokens", total),
        ] {
            assert!(event.get(field).is_some(), "missing field {field}");
            assert_eq!(event[field].as_u64(), expected, "field {field}");
        }
    }

    fn assert_uuid_v4(value: &Value) {
        let text = value.as_str().unwrap();
        let parts: Vec<&str> = text.split('-').collect();
        assert_eq!(parts.len(), 5);
        assert_eq!(parts[0].len(), 8);
        assert_eq!(parts[1].len(), 4);
        assert_eq!(parts[2].len(), 4);
        assert_eq!(parts[3].len(), 4);
        assert_eq!(parts[4].len(), 12);
        assert!(parts[2].starts_with('4'), "uuid {text}");
        assert!(matches!(parts[3].chars().next(), Some('8' | '9' | 'a' | 'b')));
    }

    #[test]
    fn ok_flow_emits_complete_camel_case_event() {
        let sink = Arc::new(RecordingSink::default());
        let route = target();
        let mut guard = guard_with(sink.clone(), Some(false), Some(&route), Some(37));
        guard.set_http_status(200);
        guard.record_first_byte();
        guard.set_tokens(tokens(Some(12), None, None, Some(34), Some(46)));
        guard.finish_ok();
        drop(guard);
        let events = sink.events();
        assert_eq!(events.len(), 1);
        let event = &events[0];
        assert_uuid_v4(&event["eventId"]);
        assert!(event["ts"].as_u64().unwrap() > 1_700_000_000_000);
        assert_eq!(event["accountId"], "u0001");
        assert_eq!(event["modelAlias"], "AGI");
        assert_eq!(event["providerName"], "provider-a");
        assert_eq!(event["upstreamModel"], "model-a-1");
        assert_eq!(event["targetId"], 7);
        assert_eq!(event["routingBucket"], 37);
        assert_eq!(event["status"], "ok");
        assert_eq!(event["httpStatus"], 200);
        assert_eq!(event["promptTokens"], 12);
        assert!(event.get("cacheCreationTokens").unwrap().is_null());
        assert!(event.get("cacheReadTokens").unwrap().is_null());
        assert_eq!(event["completionTokens"], 34);
        assert_eq!(event["totalTokens"], 46);
        assert_eq!(event["inputPricePerM"], 0.15);
        assert_eq!(event["outputPricePerM"], 0.6);
        assert_eq!(event["cacheCreationPricePerM"], 0.2);
        assert_eq!(event["cacheReadPricePerM"], 0.03);
        assert_eq!(event["pricePeriod"], "off_peak");
        assert_eq!(event["currency"], "USD");
        assert_eq!(event["priceVersion"], "v1");
        assert!(event["durationMs"].as_u64().is_some());
        assert!(event["ttftMs"].as_u64().is_some());
        assert!(event.get("error").unwrap().is_null());
        assert_eq!(event["endpoint"], "/v1/chat/completions");
        assert_eq!(event["stream"], false);
    }

    #[test]
    fn missing_usage_fields_stay_null() {
        let sink = Arc::new(RecordingSink::default());
        let mut guard = guard_with(sink.clone(), Some(false), Some(&target()), Some(1));
        guard.set_http_status(200);
        guard.set_tokens(tokens(Some(5), None, None, None, None));
        guard.finish_ok();
        let event = &sink.events()[0];
        assert_eq!(event["promptTokens"], 5);
        assert!(event.get("completionTokens").unwrap().is_null());
        assert!(event.get("totalTokens").unwrap().is_null());
        assert!(event.get("ttftMs").unwrap().is_null());
    }

    #[test]
    fn peak_period_emits_effective_peak_prices_with_per_dimension_fallback() {
        let sink = Arc::new(RecordingSink::default());
        let route = always_peak_target();
        let mut guard = guard_with(sink.clone(), Some(false), Some(&route), Some(5));
        guard.set_http_status(200);
        guard.finish_ok();
        let event = &sink.events()[0];
        assert_eq!(event["pricePeriod"], "peak");
        assert_eq!(event["inputPricePerM"], 2.0);
        assert_eq!(event["outputPricePerM"], 8.0);
        assert_eq!(event["cacheCreationPricePerM"], 0.2);
        assert_eq!(event["cacheReadPricePerM"], 0.04);
        assert_eq!(event["currency"], "USD");
        assert_eq!(event["priceVersion"], "v1");
    }

    #[test]
    fn holiday_schedule_emits_off_peak_prices() {
        let sink = Arc::new(RecordingSink::default());
        let route = always_holiday_target();
        let mut guard = guard_with(sink.clone(), Some(false), Some(&route), Some(5));
        guard.set_http_status(200);
        guard.finish_ok();
        let event = &sink.events()[0];
        assert_eq!(event["pricePeriod"], "off_peak");
        assert_eq!(event["inputPricePerM"], 0.15);
        assert_eq!(event["outputPricePerM"], 0.6);
        assert_eq!(event["cacheCreationPricePerM"], 0.2);
        assert_eq!(event["cacheReadPricePerM"], 0.03);
    }

    #[test]
    fn target_without_schedule_keeps_base_prices_even_with_peak_prices() {
        let sink = Arc::new(RecordingSink::default());
        let route = target();
        let mut guard = guard_with(sink.clone(), Some(false), Some(&route), Some(5));
        guard.set_http_status(200);
        guard.finish_ok();
        let event = &sink.events()[0];
        assert_eq!(event["pricePeriod"], "off_peak");
        assert_eq!(event["inputPricePerM"], 0.15);
        assert_eq!(event["outputPricePerM"], 0.6);
        assert_eq!(event["cacheCreationPricePerM"], 0.2);
        assert_eq!(event["cacheReadPricePerM"], 0.03);
    }

    #[test]
    fn drop_without_completion_is_cancelled_with_safe_error() {
        let sink = Arc::new(RecordingSink::default());
        let route = target();
        let mut guard = guard_with(sink.clone(), Some(true), Some(&route), Some(11));
        guard.set_http_status(200);
        guard.record_first_byte();
        guard.set_tokens(tokens(Some(1), Some(10), Some(20), Some(2), Some(3)));
        drop(guard);
        let events = sink.events();
        assert_eq!(events.len(), 1);
        let event = &events[0];
        assert_eq!(event["status"], "cancelled");
        assert_eq!(event["error"], "client_disconnected");
        assert_eq!(event["httpStatus"], 200);
        assert_eq!(event["modelAlias"], "AGI");
        assert_eq!(event["targetId"], 7);
        assert!(event["ttftMs"].as_u64().is_some());
        assert!(event["durationMs"].as_u64().is_some());
        for field in [
            "promptTokens",
            "cacheCreationTokens",
            "cacheReadTokens",
            "completionTokens",
            "totalTokens",
        ] {
            assert!(event.get(field).unwrap().is_null(), "field {field}");
        }
        assert_eq!(event["cacheCreationPricePerM"], 0.2);
        assert_eq!(event["cacheReadPricePerM"], 0.03);
    }

    #[test]
    fn drop_before_response_has_null_status_and_ttft() {
        let sink = Arc::new(RecordingSink::default());
        let guard = guard_with(sink.clone(), Some(false), Some(&target()), Some(3));
        drop(guard);
        let event = &sink.events()[0];
        assert_eq!(event["status"], "cancelled");
        assert_eq!(event["error"], "client_disconnected");
        assert!(event.get("httpStatus").unwrap().is_null());
        assert!(event.get("ttftMs").unwrap().is_null());
        assert!(event.get("promptTokens").unwrap().is_null());
    }

    #[test]
    fn observed_error_wins_over_later_disconnect() {
        let sink = Arc::new(RecordingSink::default());
        let mut guard = guard_with(sink.clone(), Some(true), Some(&target()), Some(3));
        guard.set_http_status(200);
        guard.record_first_byte();
        guard.record_error("upstream_stream_error");
        drop(guard);
        let events = sink.events();
        assert_eq!(events.len(), 1);
        assert_eq!(events[0]["status"], "error");
        assert_eq!(events[0]["error"], "upstream_stream_error");
    }

    #[test]
    fn emits_exactly_once() {
        let sink = Arc::new(RecordingSink::default());
        let mut guard = guard_with(sink.clone(), Some(false), Some(&target()), None);
        guard.set_http_status(500);
        guard.record_error("upstream_http_500");
        guard.finish_ok();
        guard.finish_ok();
        guard.finish_with_error("upstream_request_failed");
        assert!(guard.emitted());
        drop(guard);
        let events = sink.events();
        assert_eq!(events.len(), 1);
        assert_eq!(events[0]["status"], "error");
        assert_eq!(events[0]["error"], "upstream_http_500");
    }

    #[test]
    fn unknown_model_event_has_null_routing_fields() {
        let sink = Arc::new(RecordingSink::default());
        let mut guard = UsageGuard::new(
            sink.clone(),
            Instant::now(),
            "u0001",
            Some("missing"),
            "/v1/chat/completions",
            Some(false),
            None,
            None,
        );
        guard.set_http_status(404);
        guard.finish_with_error("unknown_model");
        let event = &sink.events()[0];
        assert_eq!(event["status"], "error");
        assert_eq!(event["error"], "unknown_model");
        assert_eq!(event["httpStatus"], 404);
        assert_eq!(event["modelAlias"], "missing");
        for field in [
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
            assert!(event.get(field).unwrap().is_null(), "field {field}");
        }
    }

    #[test]
    fn sse_usage_is_parsed_across_chunk_boundaries() {
        let sink = Arc::new(RecordingSink::default());
        let mut guard = guard_with(sink.clone(), Some(true), None, None);
        guard.set_http_status(200);
        let mut parser = BodyParser::new(true);
        parser.feed(
            b"data: {\"choices\":[{\"delta\":{\"content\":\"hi\"}}]}\n\ndata: {\"usage\":{\"prompt_tokens\":12,",
            &mut guard,
        );
        parser.feed(
            b"\"completion_tokens\":34,\"total_tokens\":46}}\n\ndata: [DONE]\n\n",
            &mut guard,
        );
        parser.finish(&mut guard);
        guard.finish_ok();
        let event = &sink.events()[0];
        assert_eq!(event["status"], "ok");
        assert_eq!(event["promptTokens"], 12);
        assert_eq!(event["completionTokens"], 34);
        assert_eq!(event["totalTokens"], 46);
        assert_eq!(event["stream"], true);
    }

    #[test]
    fn sse_usage_ignores_null_and_preserves_previous_values() {
        let sink = Arc::new(RecordingSink::default());
        let mut guard = guard_with(sink.clone(), Some(true), None, None);
        let mut parser = BodyParser::new(true);
        parser.feed(
            b"data: {\"usage\":{\"prompt_tokens\":5,\"completion_tokens\":7,\"total_tokens\":12}}\n\n",
            &mut guard,
        );
        parser.feed(b"data: {\"usage\":null}\n\n", &mut guard);
        parser.feed(b"data: {\"usage\":{\"prompt_tokens\":null,\"completion_tokens\":8}}\n\n", &mut guard);
        parser.finish(&mut guard);
        guard.finish_ok();
        let event = &sink.events()[0];
        assert_eq!(event["promptTokens"], 5);
        assert_eq!(event["completionTokens"], 8);
        assert_eq!(event["totalTokens"], 13);
    }

    #[test]
    fn sse_split_prompt_and_completion_usage_totals_at_emit() {
        let sink = Arc::new(RecordingSink::default());
        let route = target();
        let mut guard = guard_with(sink.clone(), Some(true), Some(&route), Some(1));
        guard.set_http_status(200);
        let mut parser = BodyParser::new(true);
        parser.feed(
            b"data: {\"usage\":{\"prompt_tokens\":100,\"prompt_tokens_details\":{\"cached_tokens\":60}}}\n\n",
            &mut guard,
        );
        parser.feed(b"data: {\"usage\":{\"completion_tokens\":20}}\n\n", &mut guard);
        parser.finish(&mut guard);
        guard.finish_ok();
        let event = &sink.events()[0];
        assert_tokens(event, Some(100), None, Some(60), Some(20), Some(120));
        assert_eq!(event["cacheCreationPricePerM"], 0.2);
        assert_eq!(event["cacheReadPricePerM"], 0.03);
    }

    #[test]
    fn sse_error_data_marks_stream_error() {
        let sink = Arc::new(RecordingSink::default());
        let mut guard = guard_with(sink.clone(), Some(true), None, None);
        guard.set_http_status(200);
        let mut parser = BodyParser::new(true);
        parser.feed(
            b"data: {\"choices\":[{\"delta\":{\"content\":\"hi\"}}]}\n\ndata: {\"error\":{\"message\":\"boom\"}}\n\n",
            &mut guard,
        );
        parser.finish(&mut guard);
        guard.finish_ok();
        let event = &sink.events()[0];
        assert_eq!(event["status"], "error");
        assert_eq!(event["error"], "upstream_stream_error");
        assert!(!event.to_string().contains("boom"));
    }

    #[test]
    fn sse_done_and_other_lines_are_ignored() {
        let sink = Arc::new(RecordingSink::default());
        let mut guard = guard_with(sink.clone(), Some(true), None, None);
        let mut parser = BodyParser::new(true);
        parser.feed(b": keep-alive\n\nevent: message\ndata: [DONE]\n\ndata: not-json\n\n", &mut guard);
        parser.finish(&mut guard);
        guard.finish_ok();
        let event = &sink.events()[0];
        assert_eq!(event["status"], "ok");
        assert!(event.get("promptTokens").unwrap().is_null());
    }

    #[test]
    fn sse_trailing_line_without_newline_is_parsed_on_finish() {
        let sink = Arc::new(RecordingSink::default());
        let mut guard = guard_with(sink.clone(), Some(true), None, None);
        let mut parser = BodyParser::new(true);
        parser.feed(
            b"data: {\"usage\":{\"prompt_tokens\":1,\"completion_tokens\":2,\"total_tokens\":3}}",
            &mut guard,
        );
        parser.finish(&mut guard);
        guard.finish_ok();
        let event = &sink.events()[0];
        assert_eq!(event["promptTokens"], 1);
        assert_eq!(event["completionTokens"], 2);
        assert_eq!(event["totalTokens"], 3);
    }

    #[test]
    fn json_usage_is_parsed_across_chunks() {
        let sink = Arc::new(RecordingSink::default());
        let mut guard = guard_with(sink.clone(), Some(false), None, None);
        guard.set_http_status(200);
        let mut parser = BodyParser::new(false);
        parser.feed(b"{\"id\":\"x\",\"usage\":{\"prompt_tokens\":1,", &mut guard);
        parser.feed(b"\"completion_tokens\":2,\"total_tokens\":3}}", &mut guard);
        parser.finish(&mut guard);
        guard.finish_ok();
        let event = &sink.events()[0];
        assert_eq!(event["status"], "ok");
        assert_eq!(event["promptTokens"], 1);
        assert_eq!(event["completionTokens"], 2);
        assert_eq!(event["totalTokens"], 3);
    }

    #[test]
    fn json_without_usage_keeps_nulls_and_no_error() {
        let sink = Arc::new(RecordingSink::default());
        let mut guard = guard_with(sink.clone(), Some(false), None, None);
        let mut parser = BodyParser::new(false);
        parser.feed(b"{\"id\":\"x\",\"choices\":[],\"error\":null}", &mut guard);
        parser.finish(&mut guard);
        guard.finish_ok();
        let event = &sink.events()[0];
        assert_eq!(event["status"], "ok");
        assert!(event.get("error").unwrap().is_null());
        assert!(event.get("promptTokens").unwrap().is_null());
    }

    #[test]
    fn json_error_object_marks_error() {
        let sink = Arc::new(RecordingSink::default());
        let mut guard = guard_with(sink.clone(), Some(false), None, None);
        guard.set_http_status(200);
        let mut parser = BodyParser::new(false);
        parser.feed(b"{\"error\":{\"message\":\"upstream secret body\"}}", &mut guard);
        parser.finish(&mut guard);
        guard.finish_ok();
        let event = &sink.events()[0];
        assert_eq!(event["status"], "error");
        assert_eq!(event["error"], "upstream_response_error");
        assert!(!event.to_string().contains("upstream secret body"));
    }

    #[test]
    fn openai_cached_usage_is_normalized_with_cache_tokens() {
        let route = target();
        let event = parse_json_usage(
            r#"{"id":"x","usage":{"prompt_tokens":100,"completion_tokens":20,"total_tokens":120,"prompt_tokens_details":{"cached_tokens":60},"cache_creation_input_tokens":10}}"#,
            Some(&route),
        );
        assert_tokens(&event, Some(100), Some(10), Some(60), Some(20), Some(120));
        assert_eq!(event["cacheCreationPricePerM"], 0.2);
        assert_eq!(event["cacheReadPricePerM"], 0.03);
        assert_eq!(event["inputPricePerM"], 0.15);
        assert_eq!(event["outputPricePerM"], 0.6);
    }

    #[test]
    fn anthropic_usage_adds_cache_tokens_to_input_tokens() {
        let route = target();
        let event = parse_json_usage(
            r#"{"type":"message","usage":{"input_tokens":10,"cache_creation_input_tokens":100,"cache_read_input_tokens":200,"output_tokens":50}}"#,
            Some(&route),
        );
        assert_tokens(&event, Some(310), Some(100), Some(200), Some(50), Some(360));
    }

    #[test]
    fn anthropic_ephemeral_cache_creation_breakdown_is_summed() {
        let route = target();
        let event = parse_json_usage(
            r#"{"usage":{"input_tokens":10,"cache_creation":{"ephemeral_5m_input_tokens":100,"ephemeral_1h_input_tokens":50},"cache_read_input_tokens":200,"output_tokens":20}}"#,
            Some(&route),
        );
        assert_tokens(&event, Some(360), Some(150), Some(200), Some(20), Some(380));
        let single = parse_json_usage(
            r#"{"usage":{"prompt_tokens":10,"cache_creation":{"ephemeral_1h_input_tokens":5},"completion_tokens":1}}"#,
            Some(&route),
        );
        assert_tokens(&single, Some(10), Some(5), None, Some(1), Some(11));
        let explicit = parse_json_usage(
            r#"{"usage":{"input_tokens":10,"cache_creation_input_tokens":7,"cache_creation":{"ephemeral_5m_input_tokens":100,"ephemeral_1h_input_tokens":50},"output_tokens":1}}"#,
            Some(&route),
        );
        assert_tokens(&explicit, Some(17), Some(7), None, Some(1), Some(18));
    }

    #[test]
    fn deepseek_usage_uses_hit_and_miss_tokens() {
        let route = target();
        let event = parse_json_usage(
            r#"{"usage":{"prompt_tokens":100,"completion_tokens":20,"total_tokens":120,"prompt_cache_hit_tokens":60,"prompt_cache_miss_tokens":40}}"#,
            Some(&route),
        );
        assert_tokens(&event, Some(100), None, Some(60), Some(20), Some(120));
        assert_eq!(event["cacheCreationPricePerM"], 0.2);
        assert_eq!(event["cacheReadPricePerM"], 0.03);
    }

    #[test]
    fn deepseek_prompt_tokens_without_cache_hit_still_counts_full_prompt() {
        let route = target();
        let event = parse_json_usage(
            r#"{"usage":{"prompt_tokens":40,"completion_tokens":20,"total_tokens":60,"prompt_cache_hit_tokens":60,"prompt_cache_miss_tokens":40}}"#,
            Some(&route),
        );
        assert_tokens(&event, Some(100), None, Some(60), Some(20), Some(120));
    }

    #[test]
    fn deepseek_hit_and_miss_total_includes_cache_creation_tokens() {
        let route = target();
        let event = parse_json_usage(
            r#"{"usage":{"prompt_tokens":40,"prompt_cache_hit_tokens":60,"prompt_cache_miss_tokens":40,"cache_creation_input_tokens":5,"completion_tokens":10}}"#,
            Some(&route),
        );
        assert_tokens(&event, Some(105), Some(5), Some(60), Some(10), Some(115));
    }

    #[test]
    fn deepseek_rule_requires_both_hit_and_miss() {
        let route = target();
        let hit_only = parse_json_usage(
            r#"{"usage":{"prompt_tokens":50,"prompt_cache_hit_tokens":60,"completion_tokens":10}}"#,
            Some(&route),
        );
        assert_tokens(&hit_only, Some(110), None, Some(60), Some(10), Some(120));
        let miss_only = parse_json_usage(
            r#"{"usage":{"prompt_tokens":100,"prompt_cache_miss_tokens":40,"completion_tokens":10}}"#,
            Some(&route),
        );
        assert_tokens(&miss_only, Some(100), None, None, Some(10), Some(110));
    }

    #[test]
    fn deepseek_hit_and_miss_are_used_when_prompt_and_input_are_absent() {
        let route = target();
        let event = parse_json_usage(
            r#"{"usage":{"prompt_cache_hit_tokens":60,"prompt_cache_miss_tokens":40,"cache_creation_input_tokens":5,"completion_tokens":10}}"#,
            Some(&route),
        );
        assert_tokens(&event, Some(105), Some(5), Some(60), Some(10), Some(115));
    }

    #[test]
    fn cache_tokens_not_included_in_prompt_tokens_are_added() {
        let route = target();
        let event = parse_json_usage(
            r#"{"usage":{"prompt_tokens":10,"cache_creation_input_tokens":5,"cache_read_input_tokens":20,"completion_tokens":7,"total_tokens":999}}"#,
            Some(&route),
        );
        assert_tokens(&event, Some(35), Some(5), Some(20), Some(7), Some(42));
    }

    #[test]
    fn total_tokens_prefers_prompt_plus_completion_and_falls_back_to_upstream() {
        let route = target();
        let derived = parse_json_usage(
            r#"{"usage":{"prompt_tokens":10,"completion_tokens":5,"total_tokens":999}}"#,
            Some(&route),
        );
        assert_tokens(&derived, Some(10), None, None, Some(5), Some(15));
        let fallback = parse_json_usage(
            r#"{"usage":{"prompt_tokens":10,"total_tokens":99}}"#,
            Some(&route),
        );
        assert_tokens(&fallback, Some(10), None, None, None, Some(99));
        let non_numeric = parse_json_usage(
            r#"{"usage":{"prompt_tokens":10,"total_tokens":"nope"}}"#,
            Some(&route),
        );
        assert_tokens(&non_numeric, Some(10), None, None, None, None);
    }

    #[test]
    fn completion_tokens_prefers_completion_over_output() {
        let route = target();
        let event = parse_json_usage(
            r#"{"usage":{"prompt_tokens":10,"completion_tokens":7,"output_tokens":99,"total_tokens":17}}"#,
            Some(&route),
        );
        assert_tokens(&event, Some(10), None, None, Some(7), Some(17));
    }

    #[test]
    fn cache_read_prefers_anthropic_then_openai_then_deepseek_fields() {
        let route = target();
        let anthropic = parse_json_usage(
            r#"{"usage":{"input_tokens":10,"cache_read_input_tokens":11,"prompt_tokens_details":{"cached_tokens":22},"prompt_cache_hit_tokens":33,"output_tokens":1}}"#,
            Some(&route),
        );
        assert_tokens(&anthropic, Some(21), None, Some(11), Some(1), Some(22));
        let openai = parse_json_usage(
            r#"{"usage":{"input_tokens":10,"prompt_tokens_details":{"cached_tokens":22},"prompt_cache_hit_tokens":33,"output_tokens":1}}"#,
            Some(&route),
        );
        assert_tokens(&openai, Some(32), None, Some(22), Some(1), Some(33));
        let deepseek = parse_json_usage(
            r#"{"usage":{"input_tokens":10,"prompt_cache_hit_tokens":33,"output_tokens":1}}"#,
            Some(&route),
        );
        assert_tokens(&deepseek, Some(43), None, Some(33), Some(1), Some(44));
    }

    #[test]
    fn prompt_tokens_takes_precedence_over_input_tokens() {
        let route = target();
        let event = parse_json_usage(
            r#"{"usage":{"prompt_tokens":100,"input_tokens":10,"completion_tokens":20,"total_tokens":120}}"#,
            Some(&route),
        );
        assert_tokens(&event, Some(100), None, None, Some(20), Some(120));
    }

    #[test]
    fn usage_without_prompt_or_input_keeps_prompt_null() {
        let route = target();
        let event = parse_json_usage(
            r#"{"usage":{"completion_tokens":5,"total_tokens":5,"cache_read_input_tokens":3}}"#,
            Some(&route),
        );
        assert_tokens(&event, None, None, Some(3), Some(5), Some(5));
    }

    #[test]
    fn cache_prices_come_from_routed_target_and_default_to_null() {
        let route = target();
        let priced = parse_json_usage(
            r#"{"usage":{"prompt_tokens":100,"completion_tokens":20,"prompt_tokens_details":{"cached_tokens":60},"cache_creation_input_tokens":10}}"#,
            Some(&route),
        );
        assert_eq!(priced["cacheCreationPricePerM"], 0.2);
        assert_eq!(priced["cacheReadPricePerM"], 0.03);
        let mut unpriced = target();
        unpriced.cache_creation_price_per_m = None;
        unpriced.cache_read_price_per_m = None;
        let event = parse_json_usage(
            r#"{"usage":{"prompt_tokens":100,"completion_tokens":20,"prompt_tokens_details":{"cached_tokens":60},"cache_creation_input_tokens":10}}"#,
            Some(&unpriced),
        );
        assert_tokens(&event, Some(100), Some(10), Some(60), Some(20), Some(120));
        assert!(event.get("cacheCreationPricePerM").unwrap().is_null());
        assert!(event.get("cacheReadPricePerM").unwrap().is_null());
        let unmatched = parse_json_usage(
            r#"{"usage":{"prompt_tokens":100,"completion_tokens":20,"prompt_tokens_details":{"cached_tokens":60},"cache_creation_input_tokens":10}}"#,
            None,
        );
        assert_tokens(&unmatched, Some(100), Some(10), Some(60), Some(20), Some(120));
        assert!(unmatched.get("cacheCreationPricePerM").unwrap().is_null());
        assert!(unmatched.get("cacheReadPricePerM").unwrap().is_null());
    }

    #[test]
    fn sse_cache_usage_merges_only_present_fields_across_chunks() {
        let sink = Arc::new(RecordingSink::default());
        let route = target();
        let mut guard = guard_with(sink.clone(), Some(true), Some(&route), Some(1));
        guard.set_http_status(200);
        let mut parser = BodyParser::new(true);
        parser.feed(
            b"data: {\"usage\":{\"prompt_tokens\":100,\"prompt_tokens_details\":{\"cached_tokens\":60},\"completion_tokens\":20,\"total_tokens\":120}}\n\n",
            &mut guard,
        );
        parser.feed(
            b"data: {\"usage\":{\"cache_creation_input_tokens\":10,\"prompt_tokens\":100}}\n\n",
            &mut guard,
        );
        parser.feed(b"data: {\"usage\":null}\n\n", &mut guard);
        parser.feed(b"data: {\"usage\":{}}\n\n", &mut guard);
        parser.finish(&mut guard);
        guard.finish_ok();
        let events = sink.events();
        assert_eq!(events.len(), 1);
        let event = &events[0];
        assert_tokens(event, Some(100), Some(10), Some(60), Some(20), Some(120));
        assert_eq!(event["cacheCreationPricePerM"], 0.2);
        assert_eq!(event["cacheReadPricePerM"], 0.03);
    }

    #[test]
    fn non_json_and_truncated_bodies_are_tolerated() {
        for body in [&b"not json at all"[..], &b"{\"usage\":{\"prompt_tokens\":1"[..], &b""[..]] {
            let sink = Arc::new(RecordingSink::default());
            let mut guard = guard_with(sink.clone(), Some(false), None, None);
            let mut parser = BodyParser::new(false);
            parser.feed(body, &mut guard);
            parser.finish(&mut guard);
            guard.finish_ok();
            let event = &sink.events()[0];
            assert_eq!(event["status"], "ok");
            assert!(event.get("promptTokens").unwrap().is_null());
        }
    }

    #[test]
    fn giant_json_body_does_not_grow_unbounded() {
        let sink = Arc::new(RecordingSink::default());
        let mut guard = guard_with(sink.clone(), Some(false), None, None);
        let mut parser = BodyParser::new(false);
        let chunk = vec![b' '; 1024 * 1024];
        for _ in 0..20 {
            parser.feed(&chunk, &mut guard);
        }
        parser.finish(&mut guard);
        guard.finish_ok();
        let event = &sink.events()[0];
        assert_eq!(event["status"], "ok");
    }

    fn stream_of(items: Vec<Result<Bytes, BoxError>>) -> UpstreamByteStream {
        Box::pin(futures_util::stream::iter(items))
    }

    #[tokio::test]
    async fn parsed_stream_records_ttft_usage_and_ok_status() {
        let sink = Arc::new(RecordingSink::default());
        let mut guard = guard_with(sink.clone(), Some(true), None, None);
        guard.set_http_status(200);
        let first = Bytes::from_static(b"data: {\"usage\":{\"prompt_tokens\":2,\"completion_tokens\":3,");
        let second = Bytes::from_static(b"\"total_tokens\":5}}\n\ndata: [DONE]\n\n");
        let mut stream = ParsedStream::new(
            stream_of(vec![Ok(first.clone()), Ok(second.clone())]),
            guard,
            BodyParser::new(true),
        );
        let mut collected = Vec::new();
        while let Some(item) = stream.next().await {
            collected.push(item.unwrap());
        }
        drop(stream);
        let events = sink.events();
        assert_eq!(events.len(), 1);
        assert_eq!(events[0]["status"], "ok");
        assert_eq!(events[0]["promptTokens"], 2);
        assert_eq!(events[0]["completionTokens"], 3);
        assert_eq!(events[0]["totalTokens"], 5);
        assert!(events[0]["ttftMs"].as_u64().is_some());
        assert_eq!(collected, vec![first, second]);
    }

    #[tokio::test]
    async fn parsed_stream_drop_before_end_is_cancelled() {
        let sink = Arc::new(RecordingSink::default());
        let mut guard = guard_with(sink.clone(), Some(true), None, None);
        guard.set_http_status(200);
        let first = Bytes::from_static(b"data: {\"choices\":[{\"delta\":{\"content\":\"hi\"}}]}\n\n");
        let mut stream = ParsedStream::new(
            stream_of(vec![Ok(first), Ok(Bytes::from_static(b"data: more\n\n"))]),
            guard,
            BodyParser::new(true),
        );
        let one = stream.next().await.unwrap().unwrap();
        assert!(!one.is_empty());
        assert!(sink.events().is_empty());
        drop(stream);
        let events = sink.events();
        assert_eq!(events.len(), 1);
        assert_eq!(events[0]["status"], "cancelled");
        assert_eq!(events[0]["error"], "client_disconnected");
        assert_eq!(events[0]["httpStatus"], 200);
        assert!(events[0]["ttftMs"].as_u64().is_some());
    }

    #[tokio::test]
    async fn parsed_stream_inner_error_marks_error_without_double_emit() {
        let sink = Arc::new(RecordingSink::default());
        let mut guard = guard_with(sink.clone(), Some(true), None, None);
        guard.set_http_status(200);
        let first = Bytes::from_static(b"data: {\"choices\":[]}\n\n");
        let failure: BoxError = Box::new(std::io::Error::new(std::io::ErrorKind::Other, "reset"));
        let mut stream = ParsedStream::new(
            stream_of(vec![Ok(first), Err(failure)]),
            guard,
            BodyParser::new(true),
        );
        assert!(stream.next().await.unwrap().is_ok());
        assert!(stream.next().await.unwrap().is_err());
        drop(stream);
        let events = sink.events();
        assert_eq!(events.len(), 1);
        assert_eq!(events[0]["status"], "error");
        assert_eq!(events[0]["error"], "upstream_stream_error");
    }

    #[test]
    fn status_enum_serializes_as_contract_strings() {
        assert_eq!(serde_json::to_string(&UsageStatus::Ok).unwrap(), "\"ok\"");
        assert_eq!(serde_json::to_string(&UsageStatus::Error).unwrap(), "\"error\"");
        assert_eq!(
            serde_json::to_string(&UsageStatus::Cancelled).unwrap(),
            "\"cancelled\""
        );
    }

    #[test]
    fn price_period_serializes_as_contract_strings() {
        assert_eq!(
            serde_json::to_string(&PricePeriod::Peak).unwrap(),
            "\"peak\""
        );
        assert_eq!(
            serde_json::to_string(&PricePeriod::OffPeak).unwrap(),
            "\"off_peak\""
        );
    }

    #[test]
    fn event_contains_every_contract_field() {
        let sink = Arc::new(RecordingSink::default());
        let mut guard = guard_with(sink.clone(), Some(false), Some(&target()), Some(2));
        guard.set_http_status(200);
        guard.finish_ok();
        let event = &sink.events()[0];
        let expected = [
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
        ];
        assert_eq!(event.as_object().unwrap().len(), expected.len());
        for field in expected {
            assert!(event.get(field).is_some(), "missing {field}");
        }
    }

    #[test]
    fn fully_populated_event_serializes_in_contract_field_order() {
        let event = UsageEvent {
            event_id: "evt-contract".to_owned(),
            ts: 1_790_560_800_000,
            account_id: "acct-contract".to_owned(),
            model_alias: Some("AGI".to_owned()),
            provider_name: Some("provider-a".to_owned()),
            upstream_model: Some("model-a-1".to_owned()),
            target_id: Some(7),
            routing_bucket: Some(12),
            status: UsageStatus::Ok,
            http_status: Some(200),
            prompt_tokens: Some(100),
            cache_creation_tokens: Some(10),
            cache_read_tokens: Some(20),
            completion_tokens: Some(30),
            total_tokens: Some(160),
            input_price_per_m: Some(1.0),
            output_price_per_m: Some(4.0),
            cache_creation_price_per_m: Some(0.5),
            cache_read_price_per_m: Some(0.02),
            price_period: Some(PricePeriod::Peak),
            currency: Some("CNY".to_owned()),
            price_version: Some("v1".to_owned()),
            duration_ms: 250,
            ttft_ms: Some(80),
            error: Some("none".to_owned()),
            endpoint: "/v1/chat/completions".to_owned(),
            stream: Some(false),
        };
        let value = serde_json::to_value(&event).unwrap();
        let keys: Vec<&str> = value
            .as_object()
            .unwrap()
            .keys()
            .map(String::as_str)
            .collect();
        assert_eq!(keys.as_slice(), USAGE_EVENT_FIELDS);
    }

    #[tokio::test]
    async fn redis_sink_failures_do_not_panic_or_block() {
        let sink = RedisSink::new("not a redis url", "stream".to_owned(), Duration::from_millis(50));
        sink.emit("{}".to_owned());
        let unreachable = RedisSink::new(
            "redis://127.0.0.1:1/",
            "stream".to_owned(),
            Duration::from_millis(100),
        );
        let started = Instant::now();
        unreachable.emit("{}".to_owned());
        assert!(started.elapsed() < Duration::from_millis(80));
        tokio::time::sleep(Duration::from_millis(250)).await;
        let disabled = RedisSink::disabled("stream".to_owned());
        disabled.emit("{}".to_owned());
    }
