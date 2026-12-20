import { z } from "zod";

import type { WikiLike } from "../context.js";

/**
 * Guild Wars 2 Wiki Semantic MediaWiki client (`api.php?action=ask`).
 *
 * Wiki content is licensed under the GNU Free Documentation License
 * (GFDL); rows ingested from it are stored with `source = 'wiki'` and
 * attributed in README.md. Be a polite client: identifying
 * User-Agent, `maxlag` so we back off when the wiki is loaded, a delay
 * between requests, a timeout on every request, and bounded retries.
 */

export const WIKI_API_URL = "https://wiki.guildwars2.com/api.php";
export const WIKI_USER_AGENT =
  "gw2-tools/0.0.0 (unofficial Guild Wars 2 fansite; weekly wiki ingestion; " +
  "+https://github.com/ckleinhans/gw2-tools)";

const askEntrySchema = z.looseObject({
  fulltext: z.string(),
  printouts: z.record(z.string(), z.array(z.unknown())).default({}),
});

const askResponseSchema = z.looseObject({
  query: z.looseObject({
    results: z.record(z.string(), askEntrySchema),
  }),
  "query-continue-offset": z.number().optional(),
});

export type WikiAskEntry = z.infer<typeof askEntrySchema>;

export interface WikiClientOptions {
  fetchFn?: typeof fetch;
  baseUrl?: string;
  userAgent?: string;
  timeoutMs?: number;
  /** Minimum delay between requests (politeness). */
  minIntervalMs?: number;
  /** SMW ask page size. */
  pageSize?: number;
  maxPages?: number;
  sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

export class WikiSmwClient implements WikiLike {
  readonly #fetchFn: typeof fetch;
  readonly #baseUrl: string;
  readonly #userAgent: string;
  readonly #timeoutMs: number;
  readonly #minIntervalMs: number;
  readonly #pageSize: number;
  readonly #maxPages: number;
  readonly #sleep: (ms: number) => Promise<void>;
  #lastRequestAt = 0;

  constructor(options: WikiClientOptions = {}) {
    this.#fetchFn = options.fetchFn ?? fetch;
    this.#baseUrl = options.baseUrl ?? WIKI_API_URL;
    this.#userAgent = options.userAgent ?? WIKI_USER_AGENT;
    this.#timeoutMs = options.timeoutMs ?? 30_000;
    this.#minIntervalMs = options.minIntervalMs ?? 500;
    this.#pageSize = options.pageSize ?? 500;
    this.#maxPages = options.maxPages ?? 100;
    this.#sleep = options.sleep ?? defaultSleep;
  }

  /**
   * Run an ask query to completion, following SMW pagination
   * (`query-continue-offset`, or a full page when the server omits it).
   * Returns the flattened result entries. Throws on any HTTP, timeout,
   * or shape failure — callers keep previously ingested data.
   */
  async askAll(query: string): Promise<WikiAskEntry[]> {
    const entries: WikiAskEntry[] = [];
    let offset = 0;
    for (let page = 0; page < this.#maxPages; page++) {
      const pagedQuery = `${query}|limit=${this.#pageSize}|offset=${offset}`;
      const body = await this.#request(pagedQuery);
      const parsed = askResponseSchema.safeParse(body);
      if (!parsed.success) {
        throw new Error(
          `wiki ask response failed validation: ${parsed.error.message}`,
        );
      }
      const pageEntries = Object.values(parsed.data.query.results);
      entries.push(...pageEntries);
      const continueOffset = parsed.data["query-continue-offset"];
      if (continueOffset !== undefined) {
        offset = continueOffset;
      } else if (pageEntries.length >= this.#pageSize) {
        offset += pageEntries.length;
      } else {
        return entries;
      }
    }
    throw new Error(
      `wiki ask query exceeded ${this.#maxPages} pages; refusing partial data`,
    );
  }

  async #request(query: string): Promise<unknown> {
    const url = new URL(this.#baseUrl);
    url.searchParams.set("action", "ask");
    url.searchParams.set("format", "json");
    url.searchParams.set("maxlag", "5");
    url.searchParams.set("query", query);

    let lastError: Error | undefined;
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt > 0) await this.#sleep(1_000 * 2 ** (attempt - 1));
      await this.#respectRateLimit();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.#timeoutMs);
      try {
        const response = await this.#fetchFn(url, {
          headers: {
            "User-Agent": this.#userAgent,
            Accept: "application/json",
          },
          signal: controller.signal,
        });
        if (response.status === 429 || response.status >= 500) {
          lastError = new Error(`wiki ask HTTP ${response.status}`);
          continue;
        }
        if (!response.ok) {
          throw new Error(`wiki ask HTTP ${response.status}`);
        }
        return (await response.json()) as unknown;
      } catch (error) {
        if (error instanceof Error && error.name === "AbortError") {
          lastError = new Error(
            `wiki ask timed out after ${this.#timeoutMs}ms`,
          );
          continue;
        }
        throw error;
      } finally {
        clearTimeout(timer);
      }
    }
    throw lastError ?? new Error("wiki ask failed");
  }

  async #respectRateLimit(): Promise<void> {
    const wait = this.#lastRequestAt + this.#minIntervalMs - Date.now();
    if (wait > 0) await this.#sleep(wait);
    this.#lastRequestAt = Date.now();
  }
}
