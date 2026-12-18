/**
 * Target URLs and shared request settings. Every value can be overridden with `-e NAME=value`.
 * Defaults target the local Docker Compose stack from the host; `run.sh` points them to the compose network instead.
 */

function trimTrailingSlash(url: string): string {
  return url.replace(/\/+$/, "");
}

/** EventHub API origin (Express back), without the `/api` prefix. */
export const BASE_URL = trimTrailingSlash(__ENV.BASE_URL ?? "http://localhost:3000");

/** EventHub front origin (Next.js). */
export const FRONT_URL = trimTrailingSlash(__ENV.FRONT_URL ?? "http://localhost:3001");

export const API_URL = `${BASE_URL}/api`;

/** Campaign identifier sent in `X-Load-Test`, to find (and exclude) the test traffic in logs and metrics. */
export const CAMPAIGN = __ENV.CAMPAIGN ?? "local";

/** Password of the seeded test accounts (see back/README.md, section Seed). Never hard-coded in the scripts. */
export const USER_PASSWORD = __ENV.USER_PASSWORD;

/**
 * A response slower than this is a failure for the user: the request is cut and counted in `http_req_failed`,
 * instead of piling up for k6's default 60 s.
 */
export const REQUEST_TIMEOUT = __ENV.REQUEST_TIMEOUT ?? "10s";

export const COMMON_HEADERS: Record<string, string> = { "X-Load-Test": CAMPAIGN };

export const JSON_HEADERS: Record<string, string> = { ...COMMON_HEADERS, "Content-Type": "application/json" };

/**
 * Nominal ("usual") traffic. Working hypothesis, not a measurement: EventHub has no production traffic yet.
 * To calibrate with real figures (peak hour, mix of actions) as soon as they exist. Iterations per second.
 */
export const NOMINAL_RATE = {
  /** API browsing: catalogue list + event detail (2 requests per iteration). */
  catalogue: Number(__ENV.NOMINAL_CATALOGUE_RATE ?? 10),
  /** Front pages rendered by Next.js: /events + /events/{id} (2 requests per iteration). */
  pages: Number(__ENV.NOMINAL_PAGES_RATE ?? 5),
  /** Member sessions: login + profile + my registrations (3 requests per iteration). */
  logins: Number(__ENV.NOMINAL_LOGIN_RATE ?? 1),
} as const;
