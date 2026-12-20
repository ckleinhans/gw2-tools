/** Shared helpers for this package's tests. Not part of the public API. */

/** A manually advanced clock plus a sleep that advances it. */
export function fakeClock(startMs = 0): {
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  sleeps: number[];
  advance: (ms: number) => void;
} {
  let currentMs = startMs;
  const sleeps: number[] = [];
  return {
    now: () => currentMs,
    sleep: async (ms: number) => {
      sleeps.push(ms);
      currentMs += ms;
    },
    sleeps,
    advance: (ms: number) => {
      currentMs += ms;
    },
  };
}

/** JSON response like the real API's, with optional extra headers. */
export function jsonResponse(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}
