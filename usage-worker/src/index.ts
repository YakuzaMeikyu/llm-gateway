import { createClient } from "redis";
import { loadConfig } from "./config.js";
import { createIngestTransport } from "./ingest-transport.js";
import { createLogger, describeError } from "./logger.js";
import { createRedisTransport } from "./redis-transport.js";
import { UsageWorker } from "./worker.js";

const CONNECT_RETRY_DELAY_MS = 1000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function main(): Promise<void> {
  const config = loadConfig();
  const logger = createLogger({
    prefix: "usage-worker",
    secrets: [config.hubInternalToken, config.redisUrl],
  });
  if (config.hubInternalToken === "") {
    logger.warn("HUB_INTERNAL_TOKEN is not configured; ingest requests will be rejected by Hub");
  }
  const client = createClient({
    url: config.redisUrl,
    socket: {
      reconnectStrategy: (retries: number) => Math.min(retries * 100, 2000),
    },
  });
  let connected = false;
  client.on("error", (error: unknown) => {
    logger.error(`redis connection error: ${describeError(error)}`);
  });
  const redis = createRedisTransport(client, {
    stream: config.stream,
    group: config.group,
    consumer: config.consumer,
  });
  const ingest = createIngestTransport({
    url: config.hubIngestUrl,
    token: config.hubInternalToken,
  });
  const worker = new UsageWorker(
    {
      stream: config.stream,
      group: config.group,
      consumer: config.consumer,
      batchSize: config.batchSize,
      blockMs: config.blockMs,
      claimIdleMs: config.claimIdleMs,
      claimIntervalMs: config.claimIntervalMs,
      ingestRetryAttempts: config.ingestRetryAttempts,
    },
    { redis, ingest, logger },
  );
  let shuttingDown = false;
  const shutdown = (signal: string): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info(`received ${signal}; stopping after current batch`);
    worker.stop();
    if (!connected || !worker.isProcessing) {
      try {
        client.destroy();
      } catch (error) {
        logger.warn(`redis destroy failed: ${describeError(error)}`);
      }
    }
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
  try {
    while (!worker.isStopped) {
      try {
        await client.connect();
        connected = true;
        logger.info("connected to redis");
        break;
      } catch (error) {
        if (worker.isStopped) break;
        logger.error(
          `redis connect failed: ${describeError(error)}; retrying in ${CONNECT_RETRY_DELAY_MS}ms`,
        );
        await sleep(CONNECT_RETRY_DELAY_MS);
      }
    }
    if (worker.isStopped) {
      logger.info("shutdown requested before redis connection; exiting");
    } else {
      await worker.run();
    }
  } finally {
    await redis.close();
  }
  logger.info("usage-worker exited");
}

main().catch((error: unknown) => {
  const logger = createLogger({
    prefix: "usage-worker",
    secrets: [process.env.HUB_INTERNAL_TOKEN ?? "", process.env.REDIS_URL ?? ""],
  });
  logger.error(`fatal: ${describeError(error)}`);
  process.exitCode = 1;
});
