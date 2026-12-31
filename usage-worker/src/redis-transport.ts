import type { AutoClaimOptions, ReadGroupOptions, StreamMessage, UsageRedis } from "./worker.js";

export interface RedisStreamClient {
  readonly isOpen: boolean;
  xGroupCreate(key: string, group: string, id: string, options?: { MKSTREAM?: boolean }): Promise<unknown>;
  xReadGroup(
    group: string,
    consumer: string,
    streams: Array<{ key: string; id: string }>,
    options?: { COUNT?: number; BLOCK?: number },
  ): Promise<unknown>;
  xAck(key: string, group: string, ids: string[]): Promise<unknown>;
  xAutoClaim(
    key: string,
    group: string,
    consumer: string,
    minIdleTime: number,
    start: string,
    options?: { COUNT?: number },
  ): Promise<unknown>;
  close(): Promise<void>;
  destroy(): void;
}

interface RedisTransportOptions {
  stream: string;
  group: string;
  consumer: string;
}

export interface RedisStreamTransport extends UsageRedis {
  close(): Promise<void>;
}

interface RawStreamMessage {
  id?: unknown;
  message?: unknown;
}

interface RawStreamReply {
  name?: unknown;
  messages?: unknown;
}

interface RawAutoClaimReply {
  nextId?: unknown;
  messages?: unknown;
}

function toStreamMessages(rawMessages: unknown): StreamMessage[] {
  if (!Array.isArray(rawMessages)) return [];
  const messages: StreamMessage[] = [];
  for (const raw of rawMessages) {
    if (typeof raw !== "object" || raw === null) continue;
    const entry = raw as RawStreamMessage;
    if (typeof entry.id !== "string") continue;
    if (typeof entry.message !== "object" || entry.message === null) continue;
    messages.push({ id: entry.id, fields: { ...(entry.message as Record<string, unknown>) } });
  }
  return messages;
}

function isBusyGroupError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return message.includes("BUSYGROUP");
}

export function createRedisTransport(client: RedisStreamClient, options: RedisTransportOptions): RedisStreamTransport {
  const { stream, group, consumer } = options;
  return {
    async ensureGroup(): Promise<void> {
      try {
        await client.xGroupCreate(stream, group, "0", { MKSTREAM: true });
      } catch (error) {
        if (!isBusyGroupError(error)) throw error;
      }
    },

    async readGroup(readOptions: ReadGroupOptions): Promise<StreamMessage[]> {
      const reply = await client.xReadGroup(
        group,
        consumer,
        [{ key: stream, id: ">" }],
        { COUNT: readOptions.count, BLOCK: readOptions.blockMs },
      );
      const streams = (reply ?? []) as unknown as RawStreamReply[];
      const messages: StreamMessage[] = [];
      for (const item of streams) {
        messages.push(...toStreamMessages(item?.messages));
      }
      return messages;
    },

    async ack(ids: string[]): Promise<void> {
      if (ids.length === 0) return;
      await client.xAck(stream, group, ids);
    },

    async autoClaim(claimOptions: AutoClaimOptions): Promise<StreamMessage[]> {
      const reply = (await client.xAutoClaim(
        stream,
        group,
        consumer,
        claimOptions.idleMs,
        "0",
        { COUNT: claimOptions.count },
      )) as unknown as RawAutoClaimReply;
      return toStreamMessages(reply?.messages);
    },

    async close(): Promise<void> {
      try {
        if (!client.isOpen) {
          client.destroy();
          return;
        }
        let timer: NodeJS.Timeout | undefined;
        try {
          await Promise.race([
            client.close(),
            new Promise<void>((resolve) => {
              timer = setTimeout(resolve, 2000);
            }),
          ]);
        } catch {
          client.destroy();
        } finally {
          if (timer) clearTimeout(timer);
        }
        if (client.isOpen) client.destroy();
      } catch {
        try {
          client.destroy();
        } catch {
          return;
        }
      }
    },
  };
}
