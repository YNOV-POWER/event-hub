import type { Threshold } from "k6/options";

/**
 * EventHub service level objectives (SLO) and the k6 thresholds that check them.
 * The figures are working hypotheses to validate with the product owner: they are set before any measurement.
 */
export const SLO = {
  /** p95 of public and authenticated API reads (catalogue, detail, profile, my registrations). */
  apiReadP95Ms: 300,
  /** p95 of a login: bcrypt (cost 12) alone takes about 250 ms by design. */
  loginP95Ms: 800,
  /** p95 of a page rendered by the Next.js server (HTML only, no browser rendering). */
  pageP95Ms: 1000,
  /** Share of failed requests (status >= 400, network error or timeout). */
  maxErrorRate: 0.01,
  /** Share of successful functional checks. */
  minChecksRate: 0.99,
} as const;

/** Value of the `endpoint` tag set on every request, used to isolate each route in the thresholds. */
export const Endpoint = {
  eventsList: "events_list",
  eventDetail: "event_detail",
  login: "login",
  me: "me",
  myRegistrations: "my_registrations",
  pageCatalogue: "page_catalogue",
  pageEvent: "page_event",
} as const;

export type EndpointName = (typeof Endpoint)[keyof typeof Endpoint];

export function p95BudgetMs(endpoint: EndpointName): number {
  switch (endpoint) {
    case Endpoint.login:
      return SLO.loginP95Ms;
    case Endpoint.pageCatalogue:
    case Endpoint.pageEvent:
      return SLO.pageP95Ms;
    case Endpoint.eventsList:
    case Endpoint.eventDetail:
    case Endpoint.me:
    case Endpoint.myRegistrations:
      return SLO.apiReadP95Ms;
  }
}

/** Global SLO thresholds plus one latency threshold per endpoint exercised by the test. */
export function sloThresholds(endpoints: readonly EndpointName[]): Record<string, Threshold[]> {
  const thresholds: Record<string, Threshold[]> = {
    http_req_failed: [`rate<${SLO.maxErrorRate}`],
    checks: [`rate>${SLO.minChecksRate}`],
  };
  for (const endpoint of endpoints) {
    thresholds[`http_req_duration{endpoint:${endpoint}}`] = [`p(95)<${p95BudgetMs(endpoint)}`];
  }
  return thresholds;
}
