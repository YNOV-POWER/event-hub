import { check, fail } from "k6";
import { SharedArray } from "k6/data";
import exec from "k6/execution";
import http from "k6/http";
import type { Params } from "k6/http";
import {
  API_URL,
  BASE_URL,
  COMMON_HEADERS,
  FRONT_URL,
  JSON_HEADERS,
  REQUEST_TIMEOUT,
  USER_PASSWORD,
} from "./config.ts";
import { Endpoint } from "./slo.ts";
import type { EndpointName } from "./slo.ts";

/** Data prepared once by `setup()` and shared (as JSON) with every VU. */
export interface TestData {
  eventIds: string[];
}

interface TestUser {
  email: string;
}

/**
 * Seeded accounts (back/prisma/seed.ts), loaded once and shared read-only between VUs.
 * Only 6 accounts exist: logins are realistic (one bcrypt comparison each), but the data sets stay small.
 */
const users = new SharedArray<TestUser>("users", () => JSON.parse(open("../../data/users.json")) as TestUser[]);

/** Catalogue queries sent by the front (DEFAULT_FILTERS: page 1, 9 items, sorted by date) and common variants. */
const CATALOGUE_QUERIES = [
  "page=1&pageSize=9&sort=startsAt",
  "page=1&pageSize=9&sort=startsAt",
  "page=2&pageSize=9&sort=startsAt",
  "page=1&pageSize=9&sort=startsAt&category=WORKSHOP",
  "page=1&pageSize=9&sort=startsAt&category=CONCERT,CONFERENCE",
  "page=1&pageSize=9&sort=startsAt&q=conf",
] as const;

function pick<T>(items: readonly T[]): T {
  const item = items[Math.floor(Math.random() * items.length)];
  if (item === undefined) {
    fail("Cannot pick an item from an empty list.");
  }
  return item;
}

/**
 * Request parameters with the `endpoint` and `type` tags. `name` groups URLs that contain an id under one value,
 * so that the `url` tag does not create one time series per event.
 */
function params(
  endpoint: EndpointName,
  type: "api" | "page",
  headers: Record<string, string> = COMMON_HEADERS,
  name?: string,
): Params {
  return {
    headers,
    timeout: REQUEST_TIMEOUT,
    tags: name === undefined ? { endpoint, type } : { endpoint, type, name },
  };
}

function isJsonArray(value: unknown): boolean {
  return Array.isArray(value);
}

/** Checks the API is up, then returns the ids of the published events to browse. Fails fast otherwise. */
export function prepareTestData({ needsLogin }: { needsLogin: boolean }): TestData {
  const health = http.get(`${BASE_URL}/health`, { headers: COMMON_HEADERS, tags: { endpoint: "setup" } });
  if (health.status !== 200) {
    fail(`API not healthy at ${BASE_URL}/health (status ${health.status}). Start the stack first.`);
  }

  const list = http.get(`${API_URL}/events?page=1&pageSize=100`, {
    headers: COMMON_HEADERS,
    tags: { endpoint: "setup" },
  });
  const eventIds = (list.json("data.#.id") as string[] | null) ?? [];
  if (list.status !== 200 || eventIds.length === 0) {
    fail("No published event found: run `docker compose exec back npm run db:seed` first.");
  }

  if (needsLogin) {
    if (USER_PASSWORD === undefined || USER_PASSWORD === "") {
      fail("USER_PASSWORD must be set to the password of the seeded accounts (back/README.md, section Seed).");
    }
    const firstUser = users[0];
    if (firstUser === undefined) {
      fail("data/users.json is empty.");
    }
    const login = http.post(
      `${API_URL}/auth/login`,
      JSON.stringify({ email: firstUser.email, password: USER_PASSWORD }),
      { headers: JSON_HEADERS, tags: { endpoint: "setup" } },
    );
    if (login.status !== 200) {
      fail(`Login of ${firstUser.email} failed (status ${login.status}): check USER_PASSWORD and the seed.`);
    }
  }

  return { eventIds };
}

/** Anonymous visitor using the API: catalogue page then one event detail. */
export function browseCatalogue(data: TestData): void {
  const list = http.get(`${API_URL}/events?${pick(CATALOGUE_QUERIES)}`, params(Endpoint.eventsList, "api"));
  check(list, {
    "events_list: status 200": (r) => r.status === 200,
    "events_list: data is a list": (r) => r.status === 200 && isJsonArray(r.json("data")),
  });

  const id = pick(data.eventIds);
  const detail = http.get(
    `${API_URL}/events/${id}`,
    params(Endpoint.eventDetail, "api", COMMON_HEADERS, `${API_URL}/events/:id`),
  );
  check(detail, {
    "event_detail: status 200": (r) => r.status === 200,
    "event_detail: expected event": (r) => r.status === 200 && r.json("data.id") === id,
  });
}

/** Anonymous visitor on the front: catalogue page then one event page, rendered by the Next.js server. */
export function browsePages(data: TestData): void {
  const catalogue = http.get(`${FRONT_URL}/events`, params(Endpoint.pageCatalogue, "page"));
  check(catalogue, {
    "page_catalogue: status 200": (r) => r.status === 200,
    "page_catalogue: HTML": (r) => String(r.headers["Content-Type"] ?? "").includes("text/html"),
  });

  const id = pick(data.eventIds);
  const eventPage = http.get(
    `${FRONT_URL}/events/${id}`,
    params(Endpoint.pageEvent, "page", COMMON_HEADERS, `${FRONT_URL}/events/:id`),
  );
  check(eventPage, {
    "page_event: status 200": (r) => r.status === 200,
    "page_event: HTML": (r) => String(r.headers["Content-Type"] ?? "").includes("text/html"),
  });
}

/**
 * Member session: login (one bcrypt comparison on the server), then the two authenticated reads the front makes
 * right after. Each iteration is a new arrival, hence a new login: this is the "connection peak" load.
 */
export function memberSession(): void {
  const user = users[exec.scenario.iterationInTest % users.length];
  if (user === undefined || USER_PASSWORD === undefined) {
    fail("Seeded users or USER_PASSWORD missing.");
  }

  const login = http.post(
    `${API_URL}/auth/login`,
    JSON.stringify({ email: user.email, password: USER_PASSWORD }),
    params(Endpoint.login, "api", JSON_HEADERS),
  );
  const loggedIn = check(login, {
    "login: status 200": (r) => r.status === 200,
    "login: access token": (r) => r.status === 200 && typeof r.json("data.accessToken") === "string",
  });
  if (!loggedIn) {
    return;
  }

  const authHeaders = { ...COMMON_HEADERS, Authorization: `Bearer ${String(login.json("data.accessToken"))}` };

  const me = http.get(`${API_URL}/me`, params(Endpoint.me, "api", authHeaders));
  check(me, {
    "me: status 200": (r) => r.status === 200,
    "me: same user": (r) => r.status === 200 && r.json("data.email") === user.email,
  });

  const registrations = http.get(
    `${API_URL}/me/registrations`,
    params(Endpoint.myRegistrations, "api", authHeaders),
  );
  check(registrations, {
    "my_registrations: status 200": (r) => r.status === 200,
    "my_registrations: data is a list": (r) => r.status === 200 && isJsonArray(r.json("data")),
  });
}
