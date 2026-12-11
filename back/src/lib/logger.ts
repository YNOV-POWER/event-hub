export type LogLevel = "debug" | "info" | "warn" | "error" | "silent";

export type ActiveLogLevel = Exclude<LogLevel, "silent">;

const LEVEL_WEIGHT: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
  silent: 100,
};

const REDACTED_KEY_PATTERN = /^(authorization|password|passwordhash|token|accesstoken|jwtsecret|secret|cookie|email)$/i;

export interface StructuredLogEntry {
  readonly timestamp: string;
  readonly level: ActiveLogLevel;
  readonly event: string;
  readonly [key: string]: unknown;
}

export interface Logger {
  debug(event: string, fields?: Record<string, unknown>): void;
  info(event: string, fields?: Record<string, unknown>): void;
  warn(event: string, fields?: Record<string, unknown>): void;
  error(event: string, fields?: Record<string, unknown>): void;
}

export interface JsonLoggerOptions {
  readonly level?: LogLevel;
  readonly writeOut?: (line: string) => void;
  readonly writeErr?: (line: string) => void;
  readonly now?: () => Date;
}

function sanitizeValue(value: unknown, depth = 0): unknown {
  if (depth > 4) {
    return "[Truncated]";
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (value instanceof Error) {
    return { name: value.name, message: value.message };
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeValue(item, depth + 1));
  }
  if (typeof value === "object" && value !== null) {
    const clean: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      if (entry === undefined) {
        continue;
      }
      if (REDACTED_KEY_PATTERN.test(key)) {
        clean[key] = "[REDACTED]";
      } else {
        clean[key] = sanitizeValue(entry, depth + 1);
      }
    }
    return clean;
  }
  return value;
}

/**
 * Structured single-line JSON logger (US30 / SCRUM-75).
 * Automatically strips/redacts sensitive keys (tokens, passwords, emails) in compliance with ADR 0002.
 */
export class JsonLogger implements Logger {
  private readonly minWeight: number;
  private readonly writeOut: (line: string) => void;
  private readonly writeErr: (line: string) => void;
  private readonly now: () => Date;

  constructor(options: JsonLoggerOptions = {}) {
    this.minWeight = LEVEL_WEIGHT[options.level ?? "info"];
    this.writeOut = options.writeOut ?? ((line) => console.info(line));
    this.writeErr = options.writeErr ?? ((line) => console.error(line));
    this.now = options.now ?? (() => new Date());
  }

  debug(event: string, fields?: Record<string, unknown>): void {
    this.emit("debug", event, fields);
  }

  info(event: string, fields?: Record<string, unknown>): void {
    this.emit("info", event, fields);
  }

  warn(event: string, fields?: Record<string, unknown>): void {
    this.emit("warn", event, fields);
  }

  error(event: string, fields?: Record<string, unknown>): void {
    this.emit("error", event, fields);
  }

  private emit(level: ActiveLogLevel, event: string, fields?: Record<string, unknown>): void {
    if (LEVEL_WEIGHT[level] < this.minWeight) {
      return;
    }
    const cleanFields = fields === undefined ? {} : (sanitizeValue(fields) as Record<string, unknown>);
    const entry: StructuredLogEntry = {
      timestamp: this.now().toISOString(),
      level,
      event,
      ...cleanFields,
    };
    const serialized = JSON.stringify(entry);
    if (level === "error") {
      this.writeErr(serialized);
    } else {
      this.writeOut(serialized);
    }
  }
}

export function createLogger(options: JsonLoggerOptions = {}): Logger {
  return new JsonLogger(options);
}
