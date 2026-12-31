import type { NormalizedUsageEvent } from "./normalize.js";
import type { IngestResponse, IngestTransport } from "./worker.js";

export interface IngestTransportOptions {
  url: string;
  token: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 10000;

export function createIngestTransport(options: IngestTransportOptions): IngestTransport {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  return {
    async post(events: NormalizedUsageEvent[]): Promise<IngestResponse> {
      const response = await fetchImpl(options.url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-hub-internal-token": options.token,
        },
        body: JSON.stringify({ events }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      await response.text().catch(() => "");
      return { status: response.status };
    },
  };
}
