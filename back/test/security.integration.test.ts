import { createServer } from "node:http";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import bcrypt from "bcrypt";
import { SignJWT } from "jose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EventCategory, EventStatus, RegistrationStatus, UserRole } from "../generated/prisma/enums.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import { createApp } from "../src/app.js";
import type { SecurityOptions } from "../src/app.js";
import { createPrismaClient } from "../src/lib/prisma.js";

const DATABASE_URL =
  process.env["DATABASE_URL"] ?? "postgresql://eventhub:eventhub@localhost:5432/eventhub";
const TEST_JWT_SECRET = "security-test-secret-with-at-least-32-chars";
const ALLOWED_ORIGIN = "http://front.example.test";
/** The only test account that can really log in (bcrypt hash, same cost as the service). */
const CAROL_EMAIL = "carol.sectest@example.com";
const CAROL_PASSWORD = "carol-sectest-password";

/** Dedicated UUID namespace (`8994`-`8996`), distinct from the other test files and from `db:seed`. */
function testId(kind: 4 | 5 | 6, index: number): string {
  return `00000000-0000-4000-899${kind}-${String(index).padStart(12, "0")}`;
}

async function signToken(userId: string, role: UserRole, secret = TEST_JWT_SECRET): Promise<string> {
  return new SignJWT({ role })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(userId)
    .setIssuedAt()
    .setExpirationTime("1h")
    .sign(new TextEncoder().encode(secret));
}

interface ProblemBody {
  type: string;
  code: string;
  status: number;
  detail: string;
  requestId: string;
}

interface TestServer {
  baseUrl: string;
  close: () => Promise<void>;
}

async function startServer(prisma: PrismaClient, security?: Partial<SecurityOptions>): Promise<TestServer> {
  const server: Server = createServer(createApp({ prisma, jwtSecret: TEST_JWT_SECRET, security }));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve()))),
  };
}

interface CallResult {
  status: number;
  headers: Headers;
  text: string;
  json: <T>() => T;
}

async function call(
  baseUrl: string,
  path: string,
  init: { method?: string; token?: string; body?: unknown; rawBody?: string; headers?: Record<string, string> } = {},
): Promise<CallResult> {
  const headers: Record<string, string> = { ...init.headers };
  if (init.token !== undefined) {
    headers["Authorization"] = `Bearer ${init.token}`;
  }
  let body: string | undefined;
  if (init.rawBody !== undefined || init.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = init.rawBody ?? JSON.stringify(init.body);
  }
  const response = await fetch(`${baseUrl}${path}`, { method: init.method ?? "GET", headers, body });
  const text = await response.text();
  return { status: response.status, headers: response.headers, text, json: <T>() => JSON.parse(text) as T };
}

/** An error body must stay a Problem Details object: no stack trace, SQL or driver message. */
function expectSafeProblem(result: CallResult, status: number, code: string): void {
  expect(result.status).toBe(status);
  expect(result.headers.get("content-type")).toMatch(/^application\/problem\+json/);
  const problem = result.json<ProblemBody>();
  expect(problem.code).toBe(code);
  expect(problem.status).toBe(status);
  expect(Object.keys(problem).sort()).toEqual(
    ["code", "detail", "instance", "requestId", "status", "title", "type"].sort(),
  );
  expect(result.text).not.toMatch(/\bat .+:\d+:\d+|SELECT|INSERT|UPDATE |uuid|prisma|SyntaxError|node_modules/i);
}

describe("API security baseline (PostgreSQL integration)", () => {
  let prisma: PrismaClient;
  let api: TestServer;

  const ownerId = testId(4, 1);
  const otherOrganizerId = testId(4, 2);
  const aliceId = testId(4, 3);
  const bobId = testId(4, 4);
  const carolId = testId(4, 5);
  const allUserIds = [ownerId, otherOrganizerId, aliceId, bobId, carolId];

  const publishedEventId = testId(5, 1);
  const draftEventId = testId(5, 2);
  const allEventIds = [publishedEventId, draftEventId];

  const aliceRegistrationId = testId(6, 1);

  let ownerToken = "";
  let otherOrganizerToken = "";
  let aliceToken = "";
  let bobToken = "";

  async function cleanup(): Promise<void> {
    await prisma.registration.deleteMany({
      where: { OR: [{ eventId: { in: allEventIds } }, { userId: { in: allUserIds } }] },
    });
    await prisma.event.deleteMany({ where: { id: { in: allEventIds } } });
    await prisma.user.deleteMany({ where: { id: { in: allUserIds } } });
  }

  beforeAll(async () => {
    prisma = createPrismaClient(DATABASE_URL);
    await cleanup();

    const dayMs = 24 * 3_600_000;
    const startsAt = new Date(Date.now() + 7 * dayMs);
    const endsAt = new Date(startsAt.getTime() + 2 * 3_600_000);

    await prisma.user.createMany({
      data: [
        { id: ownerId, email: "owner.sectest@example.com", role: UserRole.ORGANIZER },
        { id: otherOrganizerId, email: "other.sectest@example.com", role: UserRole.ORGANIZER },
        { id: aliceId, email: "alice.sectest@example.com", role: UserRole.PARTICIPANT },
        { id: bobId, email: "bob.sectest@example.com", role: UserRole.PARTICIPANT },
      ].map((user) => ({ ...user, passwordHash: "!test", displayName: user.email.split(".")[0] ?? "user" })),
    });
    await prisma.user.create({
      data: {
        id: carolId,
        email: CAROL_EMAIL,
        role: UserRole.PARTICIPANT,
        displayName: "carol",
        passwordHash: await bcrypt.hash(CAROL_PASSWORD, 12),
      },
    });
    await prisma.event.createMany({
      data: [
        { id: publishedEventId, title: "Owner Published", status: EventStatus.PUBLISHED },
        { id: draftEventId, title: "Owner Draft", status: EventStatus.DRAFT },
      ].map((event) => ({
        ...event,
        description: "",
        category: EventCategory.WORKSHOP,
        location: "Lyon",
        startsAt,
        endsAt,
        capacity: 10,
        organizerId: ownerId,
      })),
    });
    await prisma.registration.create({
      data: {
        id: aliceRegistrationId,
        eventId: publishedEventId,
        userId: aliceId,
        status: RegistrationStatus.CONFIRMED,
      },
    });

    [ownerToken, otherOrganizerToken, aliceToken, bobToken] = await Promise.all([
      signToken(ownerId, UserRole.ORGANIZER),
      signToken(otherOrganizerId, UserRole.ORGANIZER),
      signToken(aliceId, UserRole.PARTICIPANT),
      signToken(bobId, UserRole.PARTICIPANT),
    ]);

    api = await startServer(prisma, { corsOrigins: [ALLOWED_ORIGIN] });
  });

  afterAll(async () => {
    await api.close();
    await cleanup();
    await prisma.$disconnect();
  });

  describe("security headers", () => {
    it("sends hardening headers on API responses, success and error alike", async () => {
      for (const path of ["/api/events", "/api/does-not-exist"]) {
        const { headers } = await call(api.baseUrl, path);
        expect(headers.get("x-powered-by")).toBeNull();
        expect(headers.get("x-content-type-options")).toBe("nosniff");
        expect(headers.get("x-frame-options")).toBe("DENY");
        expect(headers.get("referrer-policy")).toBe("no-referrer");
        expect(headers.get("strict-transport-security")).toMatch(/max-age=\d+/);
        expect(headers.get("content-security-policy")).toBe("default-src 'none';frame-ancestors 'none'");
      }
    });

    it("relaxes the CSP for Swagger UI only, and does not serve /docs when disabled", async () => {
      const docs = await call(api.baseUrl, "/docs/");
      expect(docs.status).toBe(200);
      expect(docs.headers.get("content-security-policy")).toContain("script-src 'self'");

      const noDocs = await startServer(prisma, { exposeDocs: false });
      try {
        expect((await call(noDocs.baseUrl, "/docs/")).status).toBe(404);
      } finally {
        await noDocs.close();
      }
    });
  });

  describe("CORS", () => {
    it("allows only the configured origins, without credentials", async () => {
      const allowed = await call(api.baseUrl, "/api/events", { headers: { Origin: ALLOWED_ORIGIN } });
      expect(allowed.headers.get("access-control-allow-origin")).toBe(ALLOWED_ORIGIN);
      expect(allowed.headers.get("access-control-allow-credentials")).toBeNull();
      expect(allowed.headers.get("access-control-expose-headers")).toContain("X-Request-Id");

      const other = await call(api.baseUrl, "/api/events", { headers: { Origin: "https://evil.example.test" } });
      expect(other.headers.get("access-control-allow-origin")).toBeNull();
    });

    it("answers preflights for allowed origins only", async () => {
      const preflight = (origin: string) =>
        call(api.baseUrl, "/api/events", {
          method: "OPTIONS",
          headers: {
            Origin: origin,
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "authorization,content-type,x-request-id,idempotency-key",
          },
        });

      const allowed = await preflight(ALLOWED_ORIGIN);
      expect(allowed.status).toBe(204);
      expect(allowed.headers.get("access-control-allow-origin")).toBe(ALLOWED_ORIGIN);
      expect(allowed.headers.get("access-control-allow-headers")).toBe(
        "Authorization,Content-Type,X-Request-Id,Idempotency-Key",
      );

      const other = await preflight("https://evil.example.test");
      expect(other.headers.get("access-control-allow-origin")).toBeNull();
    });

    it("sends no CORS header at all when no origin is configured", async () => {
      const sameOriginOnly = await startServer(prisma);
      try {
        const result = await call(sameOriginOnly.baseUrl, "/api/events", { headers: { Origin: ALLOWED_ORIGIN } });
        expect(result.headers.get("access-control-allow-origin")).toBeNull();
      } finally {
        await sameOriginOnly.close();
      }
    });
  });

  describe("rate limiting", () => {
    it("answers 429 TOO_MANY_REQUESTS after too many failed logins", async () => {
      const limited = await startServer(prisma, { authRateLimit: { limit: 2, windowMs: 60_000 } });
      try {
        const attempt = () =>
          call(limited.baseUrl, "/api/auth/login", {
            method: "POST",
            body: { email: "nobody.sectest@example.com", password: "wrong password!!" },
          });
        expect((await attempt()).status).toBe(401);
        expect((await attempt()).status).toBe(401);

        const blocked = await attempt();
        expectSafeProblem(blocked, 429, "TOO_MANY_REQUESTS");
        expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
        expect(blocked.headers.get("ratelimit-policy")).toContain("q=2");
      } finally {
        await limited.close();
      }
    });

    it("does not lock a client out after a burst of concurrent valid logins, but keeps counting wrong credentials", async () => {
      const limited = await startServer(prisma, { authRateLimit: { limit: 2, windowMs: 60_000 } });
      try {
        const login = (password: string) =>
          call(limited.baseUrl, "/api/auth/login", { method: "POST", body: { email: CAROL_EMAIL, password } });

        // More valid logins in flight than the limit: the ones over it are refused while the others are running.
        const burst = await Promise.all(Array.from({ length: 6 }, () => login(CAROL_PASSWORD)));
        const burstStatuses = burst.map((result) => result.status);
        expect(burstStatuses).toContain(200);
        expect(burstStatuses).toContain(429);
        expect(burstStatuses.every((status) => status === 200 || status === 429)).toBe(true);

        // Once the burst is over, neither the valid logins nor the 429 refusals are counted any more.
        expect((await login(CAROL_PASSWORD)).status).toBe(200);

        // Wrong credentials still count, and block the client (even with the right password) once over the limit.
        expect((await login("wrong password!!")).status).toBe(401);
        expect((await login("wrong password!!")).status).toBe(401);
        expectSafeProblem(await login(CAROL_PASSWORD), 429, "TOO_MANY_REQUESTS");
      } finally {
        await limited.close();
      }
    });

    it("limits registrations per client", async () => {
      const limited = await startServer(prisma, { authRateLimit: { limit: 1, windowMs: 60_000 } });
      try {
        const attempt = () => call(limited.baseUrl, "/api/auth/register", { method: "POST", body: {} });
        expect((await attempt()).status).toBe(422);
        expectSafeProblem(await attempt(), 429, "TOO_MANY_REQUESTS");
      } finally {
        await limited.close();
      }
    });

    it("limits sensitive event registration mutations per authenticated user without blocking other users (US24)", async () => {
      const limited = await startServer(prisma, { sensitiveRateLimit: { limit: 2, windowMs: 60_000 } });
      try {
        // Alice is already registered on `publishedEventId` -> 409 twice, then 3rd call hits 429
        expect(
          (await call(limited.baseUrl, `/api/events/${publishedEventId}/registrations`, { method: "POST", token: aliceToken })).status,
        ).toBe(409);
        expect(
          (await call(limited.baseUrl, `/api/events/${publishedEventId}/registrations`, { method: "POST", token: aliceToken })).status,
        ).toBe(409);

        const blocked = await call(limited.baseUrl, `/api/events/${publishedEventId}/registrations`, {
          method: "POST",
          token: aliceToken,
        });
        expectSafeProblem(blocked, 429, "TOO_MANY_REQUESTS");
        expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);

        // Bob shares the same loopback IP but has his own per-user quota (still allowed)
        const bobAttempt = await call(limited.baseUrl, `/api/events/${draftEventId}/registrations`, {
          method: "POST",
          token: bobToken,
        });
        expect(bobAttempt.status).toBe(404);
      } finally {
        await limited.close();
      }
    });

    it("limits self-service role upgrade and organizer write routes (US24)", async () => {
      const limited = await startServer(prisma, { sensitiveRateLimit: { limit: 1, windowMs: 60_000 } });
      try {
        expect(
          (await call(limited.baseUrl, "/api/me/organizer-role", { method: "POST", token: ownerToken })).status,
        ).toBe(200);
        expectSafeProblem(
          await call(limited.baseUrl, "/api/me/organizer-role", { method: "POST", token: ownerToken }),
          429,
          "TOO_MANY_REQUESTS",
        );

        expect(
          (await call(limited.baseUrl, "/api/events", { method: "POST", token: ownerToken, body: {} })).status,
        ).toBe(422);
        expectSafeProblem(
          await call(limited.baseUrl, "/api/events", { method: "POST", token: ownerToken, body: {} }),
          429,
          "TOO_MANY_REQUESTS",
        );
      } finally {
        await limited.close();
      }
    });
  });

  describe("input validation and error bodies", () => {
    it("rejects malformed JSON with 400 without leaking parser details", async () => {
      const result = await call(api.baseUrl, "/api/auth/login", { method: "POST", rawBody: '{"email": "a@b.c",' });
      expectSafeProblem(result, 400, "MALFORMED_REQUEST");
    });

    it("rejects bodies over the size limit with 413", async () => {
      const result = await call(api.baseUrl, "/api/auth/register", {
        method: "POST",
        body: { email: "big@example.com", password: "x".repeat(100_000), displayName: "Big" },
      });
      expectSafeProblem(result, 413, "PAYLOAD_TOO_LARGE");
    });

    it("answers 404 for non-UUID ids on every :id route, never a database error", async () => {
      const id = "1' OR '1'='1";
      const encoded = encodeURIComponent(id);
      const results = await Promise.all([
        call(api.baseUrl, `/api/events/${encoded}`),
        call(api.baseUrl, `/api/events/${encoded}`, { method: "PATCH", token: ownerToken, body: {} }),
        call(api.baseUrl, `/api/events/${encoded}/registrations`, { method: "POST", token: aliceToken }),
        call(api.baseUrl, `/api/events/${encoded}/registrations/me`, { method: "DELETE", token: aliceToken }),
        call(api.baseUrl, `/api/events/${encoded}/registrations`, { token: ownerToken }),
        call(api.baseUrl, `/api/events/${encoded}/registrations/export`, { token: ownerToken }),
        call(api.baseUrl, `/api/events/${encoded}/publish`, { method: "POST", token: ownerToken }),
        call(api.baseUrl, `/api/events/${encoded}/cancel`, { method: "POST", token: ownerToken }),
      ]);
      for (const result of results) {
        expectSafeProblem(result, 404, "NOT_FOUND");
      }
    });
  });

  describe("authentication and roles on protected routes", () => {
    const protectedRoutes: { method: string; path: string; organizerOnly: boolean }[] = [
      { method: "GET", path: "/api/me", organizerOnly: false },
      { method: "GET", path: "/api/me/events", organizerOnly: true },
      { method: "POST", path: "/api/events", organizerOnly: true },
      { method: "PATCH", path: `/api/events/${testId(5, 1)}`, organizerOnly: true },
      { method: "POST", path: `/api/events/${testId(5, 1)}/registrations`, organizerOnly: false },
      { method: "DELETE", path: `/api/events/${testId(5, 1)}/registrations/me`, organizerOnly: false },
      { method: "GET", path: "/api/me/registrations", organizerOnly: false },
      { method: "GET", path: `/api/events/${testId(5, 1)}/registrations`, organizerOnly: true },
      { method: "GET", path: `/api/events/${testId(5, 1)}/registrations/export`, organizerOnly: true },
      { method: "POST", path: `/api/events/${testId(5, 2)}/publish`, organizerOnly: true },
      { method: "POST", path: `/api/events/${testId(5, 1)}/cancel`, organizerOnly: true },
    ];

    it.each(protectedRoutes)("$method $path answers 401 without a valid token", async ({ method, path }) => {
      const forged = await signToken(ownerId, UserRole.ORGANIZER, "another-secret-with-at-least-32-characters!");
      const unsigned = `${Buffer.from('{"alg":"none"}').toString("base64url")}.${Buffer.from(
        JSON.stringify({ sub: ownerId, role: UserRole.ORGANIZER, exp: Math.floor(Date.now() / 1000) + 3600 }),
      ).toString("base64url")}.`;

      for (const token of [undefined, "not-a-jwt", forged, unsigned]) {
        const result = await call(api.baseUrl, path, { method, token, body: method === "GET" ? undefined : {} });
        expectSafeProblem(result, 401, "UNAUTHENTICATED");
        expect(result.headers.get("www-authenticate")).toBe("Bearer");
      }
    });

    it.each(protectedRoutes.filter((route) => route.organizerOnly))(
      "$method $path answers 403 to a participant",
      async ({ method, path }) => {
        const body = method === "GET" ? undefined : {};
        const result = await call(api.baseUrl, path, { method, token: aliceToken, body });
        expectSafeProblem(result, 403, "FORBIDDEN");
      },
    );
  });

  describe("object-level access control (IDOR)", () => {
    it("forbids an organizer from editing another organizer's published event", async () => {
      const result = await call(api.baseUrl, `/api/events/${publishedEventId}`, {
        method: "PATCH",
        token: otherOrganizerToken,
        body: { title: "Hijacked" },
      });
      expectSafeProblem(result, 403, "FORBIDDEN");
      const stored = await prisma.event.findUniqueOrThrow({ where: { id: publishedEventId } });
      expect(stored.title).toBe("Owner Published");
    });

    it("forbids an organizer from publishing or cancelling another organizer's event", async () => {
      const cancel = await call(api.baseUrl, `/api/events/${publishedEventId}/cancel`, {
        method: "POST",
        token: otherOrganizerToken,
      });
      expectSafeProblem(cancel, 403, "FORBIDDEN");

      const publish = await call(api.baseUrl, `/api/events/${draftEventId}/publish`, {
        method: "POST",
        token: otherOrganizerToken,
      });
      expectSafeProblem(publish, 404, "NOT_FOUND");

      const statuses = await prisma.event.findMany({
        where: { id: { in: allEventIds } },
        select: { id: true, status: true },
      });
      expect(Object.fromEntries(statuses.map((event) => [event.id, event.status]))).toEqual({
        [publishedEventId]: EventStatus.PUBLISHED,
        [draftEventId]: EventStatus.DRAFT,
      });
    });

    it("hides another organizer's draft, for reads and writes alike", async () => {
      for (const token of [undefined, aliceToken, otherOrganizerToken]) {
        expectSafeProblem(await call(api.baseUrl, `/api/events/${draftEventId}`, { token }), 404, "NOT_FOUND");
      }
      const patch = await call(api.baseUrl, `/api/events/${draftEventId}`, {
        method: "PATCH",
        token: otherOrganizerToken,
        body: { title: "Hijacked" },
      });
      expectSafeProblem(patch, 404, "NOT_FOUND");

      expect((await call(api.baseUrl, `/api/events/${draftEventId}`, { token: ownerToken })).status).toBe(200);
      const stored = await prisma.event.findUniqueOrThrow({ where: { id: draftEventId } });
      expect(stored.title).toBe("Owner Draft");
    });

    it("lists only the caller's own events under /me/events", async () => {
      const result = await call(api.baseUrl, "/api/me/events", { token: otherOrganizerToken });
      expect(result.status).toBe(200);
      const ids = result.json<{ data: { id: string }[] }>().data.map((event) => event.id);
      expect(ids).not.toContain(publishedEventId);
      expect(ids).not.toContain(draftEventId);
    });

    it("lets a participant cancel only their own registration", async () => {
      const bobCancel = await call(api.baseUrl, `/api/events/${publishedEventId}/registrations/me`, {
        method: "DELETE",
        token: bobToken,
      });
      expect(bobCancel.status).toBe(204);

      // No route addresses someone else's registration by id.
      const byId = await call(api.baseUrl, `/api/events/${publishedEventId}/registrations/${aliceRegistrationId}`, {
        method: "DELETE",
        token: bobToken,
      });
      expectSafeProblem(byId, 404, "NOT_FOUND");

      const alice = await prisma.registration.findUniqueOrThrow({ where: { id: aliceRegistrationId } });
      expect(alice.status).toBe(RegistrationStatus.CONFIRMED);
    });

    it("restricts an event's registrant list and CSV export to its organizer", async () => {
      for (const suffix of ["registrations", "registrations/export"]) {
        const published = await call(api.baseUrl, `/api/events/${publishedEventId}/${suffix}`, {
          token: otherOrganizerToken,
        });
        expectSafeProblem(published, 403, "FORBIDDEN");
        expect(published.text).not.toContain("alice.sectest@example.com");

        const draft = await call(api.baseUrl, `/api/events/${draftEventId}/${suffix}`, { token: otherOrganizerToken });
        expectSafeProblem(draft, 404, "NOT_FOUND");

        const own = await call(api.baseUrl, `/api/events/${publishedEventId}/${suffix}`, { token: ownerToken });
        expect(own.status).toBe(200);
        expect(own.text).toContain("alice.sectest@example.com");
      }
    });

    it("lists only the caller's own registrations under /me/registrations", async () => {
      const result = await call(api.baseUrl, "/api/me/registrations", { token: bobToken });
      expect(result.status).toBe(200);
      const ids = result.json<{ data: { id: string }[] }>().data.map((registration) => registration.id);
      expect(ids).not.toContain(aliceRegistrationId);
    });

    it("ignores client-supplied ownership fields", async () => {
      const result = await call(api.baseUrl, "/api/events", {
        method: "POST",
        token: otherOrganizerToken,
        body: { organizerId: ownerId },
      });
      expect(result.status).toBe(422);
      expect(result.text).toContain("UNKNOWN_FIELD");
    });
  });
});
