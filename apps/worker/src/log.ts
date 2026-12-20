/**
 * Structured JSON logging for the worker: one JSON object per line on
 * stdout/stderr, so `docker compose logs` output is greppable and
 * parseable without a log-aggregation stack (README.md).
 *
 * Every string is passed through redaction first: connection-string
 * credentials, access_token parameters, bearer tokens, and GW2 API
 * key shapes must never reach the logs, even inside an error message
 * echoed back by an upstream. Callers additionally avoid logging
 * request bodies, headers, and env values at all.
 *
 * apps/web/src/server/log.ts is the same logger for the web tier;
 * keep the two in sync (a shared package for ~60 lines was not worth
 * the workspace churn).
 */

export type LogLevel = "info" | "warn" | "error";
export type LogFields = Record<string, unknown>;

/** The logger shape jobs/scheduler receive via JobContext. */
export type Logger = (
  message: string,
  fields?: LogFields,
  level?: LogLevel,
) => void;

const GW2_API_KEY_SHAPE =
  /\b[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{20}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}\b/gi;

export function redactLogString(text: string): string {
  return text
    .replace(/\b(postgres(?:ql)?):\/\/[^@\s/]+@/gi, "$1://***@")
    .replace(/access_token=[^&\s"']+/gi, "access_token=[redacted]")
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/g, "Bearer [redacted]")
    .replace(GW2_API_KEY_SHAPE, "[redacted-api-key]");
}

function redactValue(value: unknown, depth: number): unknown {
  if (typeof value === "string") return redactLogString(value);
  if (depth <= 0 || value === null || typeof value !== "object") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactValue(item, depth - 1));
  }
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    out[key] = redactValue(item, depth - 1);
  }
  return out;
}

export function formatLogLine(
  level: LogLevel,
  msg: string,
  fields: LogFields = {},
  now: Date = new Date(),
): string {
  return JSON.stringify({
    ts: now.toISOString(),
    level,
    component: "worker",
    msg: redactLogString(msg),
    ...(redactValue(fields, 3) as LogFields),
  });
}

export function logEvent(
  level: LogLevel,
  msg: string,
  fields: LogFields = {},
): void {
  const line = formatLogLine(level, msg, fields);
  if (level === "error") console.error(line);
  else console.log(line);
}

/** Error -> log fields (name/message/stack, redacted by formatLogLine). */
export function errorFields(error: unknown): LogFields {
  if (error instanceof Error) {
    return {
      errorName: error.name,
      errorMessage: error.message,
      ...(error.stack ? { errorStack: error.stack.slice(0, 2000) } : {}),
    };
  }
  return { errorMessage: String(error) };
}
