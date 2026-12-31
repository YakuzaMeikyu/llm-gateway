use std::sync::Mutex;

use uuid::Uuid;

use crate::config::TargetConfig;

#[derive(Debug, Clone, Copy)]
pub struct RouteSelection<'a> {
    pub target: &'a TargetConfig,
    pub bucket: u64,
    pub total_weight: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct RouteKey {
    window: u64,
    model: String,
    targets: Vec<(u64, u64)>,
}

#[derive(Debug, Default)]
struct RouteCache {
    key: Option<RouteKey>,
    bucket: u64,
}

pub struct RoutingState {
    window_ms: u64,
    cache: Mutex<RouteCache>,
}

impl RoutingState {
    pub fn new(window_ms: u64) -> Self {
        Self {
            window_ms: window_ms.max(1),
            cache: Mutex::new(RouteCache::default()),
        }
    }

    pub fn select<'a>(
        &self,
        now_ms: u64,
        model: &str,
        targets: &'a [TargetConfig],
    ) -> Option<RouteSelection<'a>> {
        self.select_with_draw(now_ms, model, targets, random_u64())
    }

    pub fn select_with_draw<'a>(
        &self,
        now_ms: u64,
        model: &str,
        targets: &'a [TargetConfig],
        draw: u64,
    ) -> Option<RouteSelection<'a>> {
        let enabled = enabled_targets(targets);
        let total_weight = total_weight(&enabled);
        if total_weight == 0 {
            return None;
        }
        let key = RouteKey {
            window: window_index(now_ms, self.window_ms),
            model: model.to_owned(),
            targets: enabled
                .iter()
                .map(|target| (target.id, target.weight))
                .collect(),
        };
        let bucket = {
            let mut cache = self.cache.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
            if cache.key.as_ref() == Some(&key) {
                cache.bucket
            } else {
                let bucket = draw % total_weight;
                cache.key = Some(key);
                cache.bucket = bucket;
                bucket
            }
        };
        select_weighted(targets, bucket)
    }
}

pub fn window_index(now_ms: u64, window_ms: u64) -> u64 {
    now_ms / window_ms.max(1)
}

pub fn select_weighted<'a>(
    targets: &'a [TargetConfig],
    bucket: u64,
) -> Option<RouteSelection<'a>> {
    let enabled = enabled_targets(targets);
    let total_weight = total_weight(&enabled);
    if total_weight == 0 {
        return None;
    }
    let mut cumulative = 0u64;
    for target in enabled {
        cumulative = cumulative.saturating_add(target.weight);
        if bucket < cumulative {
            return Some(RouteSelection {
                target,
                bucket,
                total_weight,
            });
        }
    }
    None
}

fn enabled_targets(targets: &[TargetConfig]) -> Vec<&TargetConfig> {
    let mut enabled: Vec<&TargetConfig> = targets.iter().filter(|target| target.enabled).collect();
    enabled.sort_by_key(|target| target.id);
    enabled
}

fn total_weight(enabled: &[&TargetConfig]) -> u64 {
    enabled
        .iter()
        .fold(0u64, |acc, target| acc.saturating_add(target.weight))
}

fn random_u64() -> u64 {
    let bytes = Uuid::new_v4().into_bytes();
    u64::from_be_bytes([
        bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5], bytes[6], bytes[7],
    ])
}

#[cfg(test)]
mod tests {
    use super::*;

    const MODEL: &str = "AGI";

    fn effort_target(
        id: u64,
        provider_name: &str,
        upstream_model: &str,
        effort: &str,
        weight: u64,
        enabled: bool,
    ) -> TargetConfig {
        TargetConfig {
            id,
            provider_id: Some(1),
            provider_name: provider_name.to_owned(),
            base_url: "http://127.0.0.1:1/v1".to_owned(),
            api_key: "sk-test-provider-a".to_owned(),
            upstream_model: upstream_model.to_owned(),
            effort: effort.to_owned(),
            weight,
            enabled,
            input_price_per_m: None,
            output_price_per_m: None,
            cache_creation_price_per_m: None,
            cache_read_price_per_m: None,
            peak_input_price_per_m: None,
            peak_output_price_per_m: None,
            peak_cache_creation_price_per_m: None,
            peak_cache_read_price_per_m: None,
            peak_schedule: None,
            currency: None,
            price_version: None,
        }
    }

    fn target(id: u64, weight: u64, enabled: bool) -> TargetConfig {
        effort_target(id, "provider-a", "model-a", "high", weight, enabled)
    }

    fn next_draw(state: &mut u64) -> u64 {
        let mut value = *state;
        value ^= value << 13;
        value ^= value >> 7;
        value ^= value << 17;
        *state = value;
        value
    }

    #[test]
    fn window_index_floors_by_window_length() {
        assert_eq!(window_index(0, 1000), 0);
        assert_eq!(window_index(999, 1000), 0);
        assert_eq!(window_index(1000, 1000), 1);
        assert_eq!(window_index(1999, 1000), 1);
        assert_eq!(window_index(1500, 0), 1500);
    }

    #[test]
    fn select_weighted_maps_cumulative_boundaries_in_id_order() {
        let targets = vec![target(2, 70, true), target(1, 30, true)];
        for (bucket, expected_id) in [(0u64, 1u64), (29, 1), (30, 2), (99, 2)] {
            let selection = select_weighted(&targets, bucket).unwrap();
            assert_eq!(selection.target.id, expected_id, "bucket {bucket}");
            assert_eq!(selection.bucket, bucket);
            assert_eq!(selection.total_weight, 100);
        }
        assert!(select_weighted(&targets, 100).is_none());
    }

    #[test]
    fn skips_disabled_and_zero_weight_targets() {
        let targets = vec![
            target(1, 0, true),
            target(2, 50, true),
            target(3, 100, false),
            target(4, 50, true),
        ];
        for bucket in 0..100 {
            let selection = select_weighted(&targets, bucket).unwrap();
            assert!(selection.target.id == 2 || selection.target.id == 4);
            assert_eq!(selection.total_weight, 100);
            let expected_id = if bucket < 50 { 2 } else { 4 };
            assert_eq!(selection.target.id, expected_id, "bucket {bucket}");
        }
    }

    #[test]
    fn returns_none_without_selectable_weight() {
        let empty: Vec<TargetConfig> = Vec::new();
        let targets = vec![target(1, 0, true), target(2, 10, false)];
        let state = RoutingState::new(1000);
        assert!(state.select(0, MODEL, &targets).is_none());
        assert!(state.select(0, MODEL, &empty).is_none());
        assert!(select_weighted(&targets, 0).is_none());
        assert!(select_weighted(&empty, 0).is_none());
    }

    #[test]
    fn same_window_is_sticky_and_next_window_redraws() {
        let targets = vec![target(1, 30, true), target(2, 70, true)];
        let state = RoutingState::new(1000);
        let first = state.select_with_draw(1500, MODEL, &targets, 10).unwrap();
        assert_eq!(first.target.id, 1);
        assert_eq!(first.bucket, 10);
        for draw in [80u64, 95, 0] {
            let repeated = state.select_with_draw(1500, MODEL, &targets, draw).unwrap();
            assert_eq!(repeated.target.id, 1, "draw {draw} must not replace window selection");
            assert_eq!(repeated.bucket, 10);
        }
        let repeated_same_window = state.select_with_draw(1999, MODEL, &targets, 80).unwrap();
        assert_eq!(repeated_same_window.target.id, 1);
        let next_window = state.select_with_draw(2000, MODEL, &targets, 80).unwrap();
        assert_eq!(next_window.target.id, 2);
        assert_eq!(next_window.bucket, 80);
        let window_after = state.select_with_draw(3000, MODEL, &targets, 5).unwrap();
        assert_eq!(window_after.target.id, 1);
        assert_eq!(window_after.bucket, 5);
    }

    #[test]
    fn selection_is_shared_across_agents_and_does_not_depend_on_caller() {
        let targets = vec![
            effort_target(1, "provider-a", "model-a-1", "low", 30, true),
            effort_target(2, "provider-a", "model-a-1", "high", 70, true),
        ];
        let state = RoutingState::new(500);
        let selection = state.select_with_draw(1200, MODEL, &targets, 42).unwrap();
        assert_eq!(selection.target.id, 2);
        let second = state.select_with_draw(1300, MODEL, &targets, 1).unwrap();
        assert_eq!(second.target.id, 2);
        assert_eq!(second.target.effort, "high");
        assert_eq!(second.bucket, 42);
    }

    #[test]
    fn route_affecting_config_change_redraws_within_same_window() {
        let state = RoutingState::new(1000);
        let before = vec![target(1, 30, true), target(2, 70, true)];
        let first = state.select_with_draw(100, MODEL, &before, 10).unwrap();
        assert_eq!(first.target.id, 1);
        let reweighted = vec![target(1, 30, true), target(2, 70, true)];
        let same = state.select_with_draw(200, MODEL, &reweighted, 90).unwrap();
        assert_eq!(same.target.id, 1);
        assert_eq!(same.bucket, 10);
        let changed = vec![target(1, 10, true), target(2, 90, true)];
        let redrawn = state.select_with_draw(300, MODEL, &changed, 90).unwrap();
        assert_eq!(redrawn.target.id, 2);
        assert_eq!(redrawn.bucket, 90);
        let disabled = vec![target(1, 30, false), target(2, 70, true)];
        let fallback = state.select_with_draw(400, MODEL, &disabled, 10).unwrap();
        assert_eq!(fallback.target.id, 2);
        assert_eq!(fallback.bucket, 10);
        assert_eq!(fallback.total_weight, 70);
    }

    #[test]
    fn new_window_draws_follow_configured_weight_distribution() {
        let targets = vec![target(1, 30, true), target(2, 70, true)];
        let state = RoutingState::new(1000);
        let mut seed = 0x9e3779b97f4a7c15u64;
        let total = 20000u64;
        let mut first = 0usize;
        for window in 0..total {
            let draw = next_draw(&mut seed);
            let selection = state
                .select_with_draw(window * 1000, MODEL, &targets, draw)
                .unwrap();
            assert_eq!(selection.total_weight, 100);
            if selection.target.id == 1 {
                first += 1;
            }
        }
        let ratio = first as f64 / total as f64;
        assert!((ratio - 0.30).abs() < 0.02, "ratio {ratio}");

        let three = vec![target(1, 1, true), target(2, 1, true), target(3, 1, true)];
        let mut counts = [0usize; 4];
        for window in 0..9000u64 {
            let draw = next_draw(&mut seed);
            let selection = state
                .select_with_draw(window * 1000, MODEL, &three, draw)
                .unwrap();
            counts[selection.target.id as usize] += 1;
        }
        for count in &counts[1..] {
            let ratio = *count as f64 / 9000.0;
            assert!((ratio - 1.0 / 3.0).abs() < 0.03, "ratio {ratio}");
        }
    }

    #[test]
    fn same_provider_same_model_effort_selection_mixes_across_windows() {
        let targets = vec![
            effort_target(1, "provider-a", "model-a-1", "low", 30, true),
            effort_target(2, "provider-a", "model-a-1", "high", 70, true),
        ];
        let state = RoutingState::new(1000);
        let mut seed = 0x243f6a8885a308d3u64;
        let mut low = 0usize;
        let total = 10000u64;
        for window in 0..total {
            let draw = next_draw(&mut seed);
            let selection = state
                .select_with_draw(window * 1000, MODEL, &targets, draw)
                .unwrap();
            assert_eq!(selection.target.provider_name, "provider-a");
            assert_eq!(selection.target.upstream_model, "model-a-1");
            if selection.target.effort == "low" {
                low += 1;
            } else {
                assert_eq!(selection.target.effort, "high");
            }
        }
        let ratio = low as f64 / total as f64;
        assert!((ratio - 0.30).abs() < 0.02, "ratio {ratio}");
    }

    #[test]
    fn single_target_bucket_stays_within_total_weight() {
        let targets = vec![target(7, 50, true)];
        let state = RoutingState::new(1000);
        let selection = state.select_with_draw(0, MODEL, &targets, 123456).unwrap();
        assert_eq!(selection.target.id, 7);
        assert_eq!(selection.total_weight, 50);
        assert_eq!(selection.bucket, 123456 % 50);
        let random = state.select(0, MODEL, &targets).unwrap();
        assert!(random.bucket < 50);
        assert_eq!(random.target.id, 7);
    }

    #[test]
    fn random_u64_varies_between_draws() {
        let first = random_u64();
        let second = random_u64();
        let third = random_u64();
        assert!(first != second || second != third);
    }
}
