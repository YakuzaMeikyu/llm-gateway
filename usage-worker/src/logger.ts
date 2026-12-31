export interface Logger {
  info(message: string): void;
  warn(message: string): void;
  error(message: string): void;
}

export interface LogWriter {
  write(chunk: string): unknown;
}

export interface LoggerOptions {
  prefix?: string;
  secrets?: string[];
  stdout?: LogWriter;
  stderr?: LogWriter;
  now?: () => Date;
}

const DEFAULT_PREFIX = "usage-worker";

export function describeError(error: unknown): string {
  if (error instanceof Error) return error.message || error.name;
  if (typeof error === "string") return error;
  return "unknown error";
}

function collectSecrets(secrets: string[]): string[] {
  const collected = new Set<string>();
  for (const secret of secrets) {
    if (!secret) continue;
    collected.add(secret);
    try {
      collected.add(encodeURIComponent(secret));
    } catch {
      collected.add(secret);
    }
    const credentials = /^[a-z][a-z0-9+.-]*:\/\/[^/@]*:([^/@]+)@/i.exec(secret);
    if (credentials?.[1]) {
      collected.add(credentials[1]);
      try {
        collected.add(decodeURIComponent(credentials[1]));
      } catch {
        collected.add(credentials[1]);
      }
    }
  }
  return [...collected].filter((item) => item.length > 0).sort((a, b) => b.length - a.length);
}

export function redactSecrets(message: string, secrets: string[]): string {
  let result = message;
  for (const secret of secrets) {
    if (!secret) continue;
    result = result.split(secret).join("***");
  }
  return result.replace(/\/\/[^/@\s]+@/g, "//***@");
}

export function createLogger(options: LoggerOptions = {}): Logger {
  const prefix = options.prefix ?? DEFAULT_PREFIX;
  const secrets = collectSecrets(options.secrets ?? []);
  const stdout = options.stdout ?? process.stdout;
  const stderr = options.stderr ?? process.stderr;
  const now = options.now ?? (() => new Date());
  const write = (level: string, message: string, writer: LogWriter): void => {
    writer.write(`${now().toISOString()} ${level} [${prefix}] ${redactSecrets(message, secrets)}\n`);
  };
  return {
    info: (message) => write("INFO", message, stdout),
    warn: (message) => write("WARN", message, stderr),
    error: (message) => write("ERROR", message, stderr),
  };
}
