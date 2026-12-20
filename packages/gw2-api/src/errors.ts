/**
 * Typed errors thrown by the GW2 API client.
 *
 * Error messages never contain API keys: callers pass any secrets that were
 * in play for a request through {@link redactSecrets} before interpolating
 * server- or network-supplied text into a message.
 */

/** Replace every occurrence of each secret in `text` with `[redacted]`. */
export function redactSecrets(
  text: string,
  secrets: readonly (string | undefined)[],
): string {
  let result = text;
  for (const secret of secrets) {
    if (secret) {
      result = result.split(secret).join("[redacted]");
    }
  }
  // Defence in depth: the client never puts keys in URLs (Authorization
  // header only), but strip an access_token parameter if one ever appears
  // in text echoed back by a server or a fetch implementation.
  return result.replace(/access_token=[^&\s"']+/gi, "access_token=[redacted]");
}

/** Base class for every error this package throws deliberately. */
export class Gw2ApiError extends Error {
  /** API path the failing request targeted, e.g. `/v2/items`. */
  readonly endpoint: string;

  constructor(message: string, endpoint: string) {
    super(message);
    this.name = new.target.name;
    this.endpoint = endpoint;
  }
}

/** The API answered with a non-success HTTP status. */
export class Gw2HttpError extends Gw2ApiError {
  readonly status: number;
  /** The `text` field of the API error body, when present (redacted). */
  readonly apiText: string | undefined;

  constructor(
    endpoint: string,
    status: number,
    apiText?: string,
    message?: string,
  ) {
    super(
      message ??
        `GW2 API request to ${endpoint} failed with HTTP ${status}` +
          (apiText ? `: ${apiText}` : ""),
      endpoint,
    );
    this.status = status;
    this.apiText = apiText;
  }
}

/**
 * HTTP 429 persisted through every retry. Distinct from {@link Gw2HttpError}
 * so callers can back off at a higher level (e.g. pause a worker) instead of
 * treating it as a generic failure.
 */
export class Gw2RateLimitError extends Gw2HttpError {
  /** Server-provided `Retry-After`, in milliseconds, when it sent one. */
  readonly retryAfterMs: number | undefined;

  constructor(endpoint: string, apiText?: string, retryAfterMs?: number) {
    super(
      endpoint,
      429,
      apiText,
      `GW2 API request to ${endpoint} was rate limited (HTTP 429) ` +
        `and retries were exhausted` +
        (apiText ? `: ${apiText}` : ""),
    );
    this.retryAfterMs = retryAfterMs;
  }
}

/** A request exceeded the configured per-request timeout. */
export class Gw2TimeoutError extends Gw2ApiError {
  readonly timeoutMs: number;

  constructor(endpoint: string, timeoutMs: number) {
    super(
      `GW2 API request to ${endpoint} timed out after ${timeoutMs}ms`,
      endpoint,
    );
    this.timeoutMs = timeoutMs;
  }
}

/** The request never produced an HTTP response (DNS, TLS, reset, ...). */
export class Gw2NetworkError extends Gw2ApiError {
  constructor(endpoint: string, causeMessage: string) {
    super(
      `GW2 API request to ${endpoint} failed before a response was ` +
        `received: ${causeMessage}`,
      endpoint,
    );
  }
}

/**
 * A success response did not match the expected shape. The message carries
 * an issue summary (paths and expected types) but never payload values, so
 * it is safe to log even for authenticated endpoints.
 */
export class Gw2ValidationError extends Gw2ApiError {
  /** Human-readable issue summary, e.g. `0.id: expected number`. */
  readonly issues: string;

  constructor(endpoint: string, issues: string) {
    super(
      `GW2 API response from ${endpoint} failed validation: ${issues}`,
      endpoint,
    );
    this.issues = issues;
  }
}
