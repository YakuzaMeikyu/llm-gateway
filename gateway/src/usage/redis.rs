use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use super::event::UsageSink;

const REDIS_WARN_INTERVAL: Duration = Duration::from_secs(30);

struct WarnGate {
    last_ms: AtomicU64,
    started: Instant,
}

impl WarnGate {
    fn new() -> Self {
        Self {
            last_ms: AtomicU64::new(0),
            started: Instant::now(),
        }
    }

    fn warn(&self, message: &str) {
        let now_ms = self.started.elapsed().as_millis() as u64;
        let last = self.last_ms.load(Ordering::Relaxed);
        let due = last == 0
            || now_ms.saturating_sub(last) >= REDIS_WARN_INTERVAL.as_millis() as u64;
        if due
            && self
                .last_ms
                .compare_exchange(last, now_ms.max(1), Ordering::Relaxed, Ordering::Relaxed)
                .is_ok()
        {
            eprintln!("[gateway] {message}");
        }
    }
}

pub struct RedisSink {
    client: Option<redis::Client>,
    stream: String,
    timeout: Duration,
    warn_gate: Arc<WarnGate>,
}

impl RedisSink {
    pub fn new(redis_url: &str, stream: String, timeout: Duration) -> Self {
        let client = match redis::Client::open(redis_url) {
            Ok(client) => Some(client),
            Err(_) => {
                eprintln!("[gateway] invalid REDIS_URL; usage events will not be written");
                None
            }
        };
        Self {
            client,
            stream,
            timeout,
            warn_gate: Arc::new(WarnGate::new()),
        }
    }

    pub fn disabled(stream: String) -> Self {
        Self {
            client: None,
            stream,
            timeout: Duration::from_millis(200),
            warn_gate: Arc::new(WarnGate::new()),
        }
    }
}

impl UsageSink for RedisSink {
    fn emit(&self, event_json: String) {
        let Some(client) = self.client.clone() else {
            return;
        };
        let Ok(handle) = tokio::runtime::Handle::try_current() else {
            return;
        };
        let stream = self.stream.clone();
        let timeout = self.timeout;
        let warn_gate = self.warn_gate.clone();
        handle.spawn(async move {
            let attempt = tokio::time::timeout(timeout, async {
                let mut connection = client.get_multiplexed_tokio_connection().await?;
                let _: () = redis::cmd("XADD")
                    .arg(&stream)
                    .arg("*")
                    .arg("event")
                    .arg(&event_json)
                    .query_async(&mut connection)
                    .await?;
                Ok::<(), redis::RedisError>(())
            })
            .await;
            match attempt {
                Ok(Ok(())) => {}
                Ok(Err(_)) => warn_gate.warn("redis usage write failed; event dropped"),
                Err(_) => warn_gate.warn("redis usage write timed out; event dropped"),
            }
        });
    }
}
