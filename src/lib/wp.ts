/**
 * WPGraphQL client using native fetch.
 *
 * Why fetch and not graphql-request or Apollo? In App Router with Server
 * Components, native fetch supports Next.js's cache/ISR directly (the
 * `next.revalidate` option) — zero extra dependencies. graphql-request would
 * be syntactic sugar; Apollo adds a client-side cache we don't need here. If
 * you ever want either, this is the only file to change.
 *
 * Bilingual (WP Multilang): the locale is passed as ?lang=es|en on the
 * endpoint URL. Every query receives `locale` and asks for content in that
 * language.
 */

const ENDPOINT =
  process.env.WORDPRESS_API_URL ?? "https://mall-headless.local/graphql";

type FetchArgs = {
  query: string;
  variables?: Record<string, unknown>;
  /** Language for WP Multilang (?lang=). */
  locale?: string;
  /** ISR revalidation in seconds. 0 = no cache. */
  revalidate?: number;
  /**
   * Cache tags for on-demand invalidation with revalidateTag().
   * Always paired with revalidate as a time-based fallback.
   */
  tags?: string[];
};

/**
 * "Busy, ask again": shared hosting answers 508 when the plan runs out of PHP
 * processes, and 503 during short overloads. Both clear in a moment.
 */
const BUSY_STATUSES = new Set([503, 508]);

/** Pause before each retry, in ms. Two retries add 2.25 s at most. */
const RETRY_DELAYS = [400, 1100];

/**
 * POST to WPGraphQL, retrying while the server is busy.
 *
 * Only safe because every query here is a read: do not send mutations through
 * it. Other failures (network, 500, GraphQL errors) are not retried. Up to 50%
 * is added to each pause so simultaneous requests do not all return at once.
 */
async function fetchWithRetry(url: string, init: RequestInit): Promise<Response> {
  for (const delay of RETRY_DELAYS) {
    const res = await fetch(url, init);
    if (!BUSY_STATUSES.has(res.status)) return res;
    // Release the connection: this body is never read.
    await res.body?.cancel();
    const wait = Math.round(delay * (1 + Math.random() / 2));
    console.warn(`[wp] WPGraphQL responded ${res.status}, retrying in ${wait} ms`);
    await new Promise((resolve) => setTimeout(resolve, wait));
  }
  return fetch(url, init);
}

export async function fetchGraphQL<T>({
  query,
  variables,
  locale,
  revalidate = 60,
  tags,
}: FetchArgs): Promise<T> {
  const url = locale ? `${ENDPOINT}?lang=${encodeURIComponent(locale)}` : ENDPOINT;

  const res = await fetchWithRetry(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query, variables }),
    next: { revalidate, ...(tags?.length ? { tags } : {}) },
  });

  if (!res.ok) {
    throw new Error(`WPGraphQL responded ${res.status} ${res.statusText}`);
  }

  const json = (await res.json()) as {
    data?: T;
    errors?: Array<{ message: string }>;
  };

  if (json.errors?.length) {
    throw new Error(json.errors.map((e) => e.message).join(" | "));
  }

  if (!json.data) {
    throw new Error("WPGraphQL returned no data.");
  }

  return json.data;
}
