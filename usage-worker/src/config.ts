export interface AppConfig {
  redisUrl: string;
  stream: string;
  group: string;
  consumer: string;
  hubIngestUrl: string;
  hubInternalToken: string;
  batchSize: number;
  blockMs: number;
  claimIdleMs: number;
  claimIntervalMs: number;
  ingestRetryAttempts: number;
}

export const DEFAULTS = {
  redisUrl: "redis://redis:6379",
  stream: "wechat:llm:usage:events",
  group: "usage-compute",
  consumer: "usage-worker-1",
  hubIngestUrl: "http://adapter:8080/internal/usage/ingest",
  hubInternalToken: "",
  batchSize: 50,
  blockMs: 5000,
  claimIdleMs: 60000,
  claimIntervalMs: 30000,
  ingestRetryAttempts: 5,
} as const;

function readString(value: string | undefined, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim();
  return trimmed === "" ? fallback : trimmed;
}

function readInteger(value: string | undefined, fallback: number, min: number): number {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim();
  if (trimmed === "") return fallback;
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed < min) return fallback;
  return parsed;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  return {
    redisUrl: readString(env.REDIS_URL, DEFAULTS.redisUrl),
    stream: readString(env.USAGE_STREAM, DEFAULTS.stream),
    group: readString(env.USAGE_GROUP, DEFAULTS.group),
    consumer: readString(env.USAGE_CONSUMER, DEFAULTS.consumer),
    hubIngestUrl: readString(env.HUB_INGEST_URL, DEFAULTS.hubIngestUrl),
    hubInternalToken: typeof env.HUB_INTERNAL_TOKEN === "string" ? env.HUB_INTERNAL_TOKEN : DEFAULTS.hubInternalToken,
    batchSize: readInteger(env.BATCH_SIZE, DEFAULTS.batchSize, 1),
    blockMs: readInteger(env.BLOCK_MS, DEFAULTS.blockMs, 1),
    claimIdleMs: readInteger(env.CLAIM_IDLE_MS, DEFAULTS.claimIdleMs, 0),
    claimIntervalMs: readInteger(env.CLAIM_INTERVAL_MS, DEFAULTS.claimIntervalMs, 0),
    ingestRetryAttempts: readInteger(env.INGEST_RETRY_ATTEMPTS, DEFAULTS.ingestRetryAttempts, 0),
  };
}
