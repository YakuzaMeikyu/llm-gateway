import { ackDecision, normalizeFields, type NormalizedUsageEvent } from "./normalize.js";
import { describeError, type Logger } from "./logger.js";

export interface StreamMessage {
  id: string;
  fields: Record<string, unknown>;
}

export interface ReadGroupOptions {
  count: number;
  blockMs: number;
}

export interface AutoClaimOptions {
  idleMs: number;
  count: number;
}

export interface UsageRedis {
  ensureGroup(): Promise<void>;
  readGroup(options: ReadGroupOptions): Promise<StreamMessage[]>;
  ack(ids: string[]): Promise<void>;
  autoClaim(options: AutoClaimOptions): Promise<StreamMessage[]>;
}

export interface IngestResponse {
  status: number;
}

export interface IngestTransport {
  post(events: NormalizedUsageEvent[]): Promise<IngestResponse>;
}

export interface WorkerOptions {
  stream: string;
  group: string;
  consumer: string;
  batchSize: number;
  blockMs: number;
  claimIdleMs: number;
  claimIntervalMs: number;
  ingestRetryAttempts: number;
  retryBaseDelayMs?: number;
  maxRetryDelayMs?: number;
  loopErrorDelayMs?: number;
}

export interface WorkerDeps {
  redis: UsageRedis;
  ingest: IngestTransport;
  logger: Logger;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export interface BatchOutcome {
  received: number;
  valid: number;
  invalid: number;
  acked: number;
  delivered: boolean;
}

export type BatchSource = "read" | "claim";

const DEFAULT_RETRY_BASE_DELAY_MS = 200;
const DEFAULT_MAX_RETRY_DELAY_MS = 5000;
const DEFAULT_LOOP_ERROR_DELAY_MS = 1000;

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

export class UsageWorker {
  readonly stream: string;
  readonly group: string;
  readonly consumer: string;

  private readonly redis: UsageRedis;
  private readonly ingest: IngestTransport;
  private readonly logger: Logger;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly batchSize: number;
  private readonly blockMs: number;
  private readonly claimIdleMs: number;
  private readonly claimIntervalMs: number;
  private readonly ingestRetryAttempts: number;
  private readonly retryBaseDelayMs: number;
  private readonly maxRetryDelayMs: number;
  private readonly loopErrorDelayMs: number;

  private stopped = false;
  private groupReady = false;
  private inBatch = false;
  private lastClaimAt: number;

  constructor(options: WorkerOptions, deps: WorkerDeps) {
    this.stream = options.stream;
    this.group = options.group;
    this.consumer = options.consumer;
    this.batchSize = options.batchSize;
    this.blockMs = options.blockMs;
    this.claimIdleMs = options.claimIdleMs;
    this.claimIntervalMs = options.claimIntervalMs;
    this.ingestRetryAttempts = options.ingestRetryAttempts;
    this.retryBaseDelayMs = options.retryBaseDelayMs ?? DEFAULT_RETRY_BASE_DELAY_MS;
    this.maxRetryDelayMs = options.maxRetryDelayMs ?? DEFAULT_MAX_RETRY_DELAY_MS;
    this.loopErrorDelayMs = options.loopErrorDelayMs ?? DEFAULT_LOOP_ERROR_DELAY_MS;
    this.redis = deps.redis;
    this.ingest = deps.ingest;
    this.logger = deps.logger;
    this.now = deps.now ?? (() => Date.now());
    this.sleep = deps.sleep ?? defaultSleep;
    this.lastClaimAt = this.now() - this.claimIntervalMs;
  }

  get isProcessing(): boolean {
    return this.inBatch;
  }

  get isStopped(): boolean {
    return this.stopped;
  }

  stop(): void {
    this.stopped = true;
  }

  async run(): Promise<void> {
    this.logger.info(
      `worker starting: stream=${this.stream} group=${this.group} consumer=${this.consumer} batchSize=${this.batchSize} blockMs=${this.blockMs}`,
    );
    while (!this.stopped) {
      try {
        if (!this.groupReady) {
          try {
            await this.redis.ensureGroup();
            this.groupReady = true;
            this.logger.info(`consumer group ready: stream=${this.stream} group=${this.group}`);
          } catch (error) {
            if (this.stopped) break;
            this.logger.error(
              `ensure consumer group failed: ${describeError(error)}; retrying in ${this.loopErrorDelayMs}ms`,
            );
            await this.sleep(this.loopErrorDelayMs);
            continue;
          }
        }
        if (this.stopped) break;
        if (this.claimIsDue()) {
          const claimed = await this.redis.autoClaim({ idleMs: this.claimIdleMs, count: this.batchSize });
          this.lastClaimAt = this.now();
          if (claimed.length > 0) {
            this.logger.info(`reclaimed ${claimed.length} pending message(s) from group=${this.group}`);
            await this.processBatch(claimed, "claim");
          }
          if (this.stopped) break;
        }
        const messages = await this.redis.readGroup({ count: this.batchSize, blockMs: this.blockMs });
        if (messages.length > 0) {
          await this.processBatch(messages, "read");
        }
      } catch (error) {
        this.groupReady = false;
        if (this.stopped) break;
        this.logger.error(
          `worker loop error: ${describeError(error)}; retrying in ${this.loopErrorDelayMs}ms`,
        );
        await this.sleep(this.loopErrorDelayMs);
      }
    }
    this.logger.info("worker stopped reading");
  }

  async processBatch(messages: StreamMessage[], source: BatchSource = "read"): Promise<BatchOutcome> {
    if (messages.length === 0) {
      return { received: 0, valid: 0, invalid: 0, acked: 0, delivered: false };
    }
    this.inBatch = true;
    try {
      const valid: Array<{ id: string; event: NormalizedUsageEvent }> = [];
      const invalidIds: string[] = [];
      for (const message of messages) {
        const result = normalizeFields(message.fields, this.now());
        if (result.ok) {
          valid.push({ id: message.id, event: result.event });
        } else {
          invalidIds.push(message.id);
          this.logger.warn(`invalid usage message ${message.id}: ${result.reason}`);
        }
      }
      if (invalidIds.length > 0) {
        await this.redis.ack(invalidIds);
        this.logger.warn(`acked ${invalidIds.length} invalid message(s) without ingest`);
      }
      if (valid.length === 0) {
        this.logger.info(`batch from ${source}: received=${messages.length} valid=0 invalid=${invalidIds.length} acked=${invalidIds.length}`);
        return {
          received: messages.length,
          valid: 0,
          invalid: invalidIds.length,
          acked: invalidIds.length,
          delivered: false,
        };
      }
      const delivered = await this.deliver(valid.map((item) => item.event));
      if (!delivered) {
        this.logger.error(
          `batch from ${source}: received=${messages.length} valid=${valid.length} invalid=${invalidIds.length} delivered=0; leaving ${valid.length} message(s) pending`,
        );
        return {
          received: messages.length,
          valid: valid.length,
          invalid: invalidIds.length,
          acked: invalidIds.length,
          delivered: false,
        };
      }
      await this.redis.ack(valid.map((item) => item.id));
      const acked = invalidIds.length + valid.length;
      this.logger.info(
        `batch from ${source}: received=${messages.length} valid=${valid.length} invalid=${invalidIds.length} acked=${acked}`,
      );
      return {
        received: messages.length,
        valid: valid.length,
        invalid: invalidIds.length,
        acked,
        delivered: true,
      };
    } finally {
      this.inBatch = false;
    }
  }

  private claimIsDue(): boolean {
    return this.now() - this.lastClaimAt >= this.claimIntervalMs;
  }

  private async deliver(events: NormalizedUsageEvent[]): Promise<boolean> {
    const maxAttempts = 1 + this.ingestRetryAttempts;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const response = await this.ingest.post(events);
        if (ackDecision(response?.status).ack) {
          this.logger.info(`ingested ${events.length} event(s): status=${response.status} attempt=${attempt}/${maxAttempts}`);
          return true;
        }
        this.logger.warn(`ingest attempt ${attempt}/${maxAttempts} failed: status=${response?.status ?? "none"}`);
      } catch (error) {
        this.logger.warn(
          `ingest attempt ${attempt}/${maxAttempts} failed: ${describeError(error)}`,
        );
      }
      if (attempt < maxAttempts) {
        const delay = Math.min(this.retryBaseDelayMs * 2 ** (attempt - 1), this.maxRetryDelayMs);
        await this.sleep(delay);
      }
    }
    return false;
  }
}
