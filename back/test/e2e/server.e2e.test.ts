import { afterAll, describe, expect, it } from "vitest";
import { request } from "../support/http.js";
import { runUntilExit, serverEnv, startServer } from "./support/server.js";
import type { RunningServer } from "./support/server.js";

const FRONT_ORIGIN = "http://front.e2e.example.com";

/**
 * The API as deployed: `src/server.ts` in its own process, configured by environment variables only.
 * Checks the wiring of `server.ts` (env -> security options, docs, shutdown) that `createApp` tests cannot see.
 */
describe("API process: configuration and lifecycle (e2e)", () => {
  const started: RunningServer[] = [];

  async function start(overrides: Parameters<typeof serverEnv>[0]): Promise<RunningServer> {
    const server = await startServer(serverEnv(overrides));
    started.push(server);
    return server;
  }

  afterAll(async () => {
    await Promise.all(started.map((server) => server.stop("SIGKILL")));
  });

  it.each([
    { variable: "JWT_SECRET", overrides: { JWT_SECRET: "too-short" } },
    { variable: "JWT_SECRET", overrides: { JWT_SECRET: undefined } },
    { variable: "DATABASE_URL", overrides: { DATABASE_URL: undefined } },
    { variable: "CORS_ORIGIN", overrides: { CORS_ORIGIN: "*" } },
  ])("refuses to start when $variable is invalid or missing", async ({ variable, overrides }) => {
    const status = await runUntilExit(serverEnv(overrides));

    expect(status.code).toBe(1);
    expect(status.output).toContain("Invalid environment configuration");
    expect(status.output).toContain(variable);
    expect(status.output).not.toContain("listening");
  });

  it("applies the production settings read from the environment: no docs, CORS allowlist, auth rate limit", async () => {
    const server = await start({ NODE_ENV: "production", CORS_ORIGIN: FRONT_ORIGIN, AUTH_RATE_LIMIT_MAX: "2" });
    const call = (path: string, options?: Parameters<typeof request>[2]) => request(server.origin, path, options);

    expect(server.output()).not.toContain("/docs");
    expect((await call("/docs/")).status).toBe(404);

    const fromFront = await call("/api/events", { headers: { Origin: FRONT_ORIGIN } });
    const fromElsewhere = await call("/api/events", { headers: { Origin: "http://evil.e2e.example.com" } });
    expect(fromFront.status).toBe(200);
    expect(fromFront.headers.get("access-control-allow-origin")).toBe(FRONT_ORIGIN);
    expect(fromElsewhere.headers.get("access-control-allow-origin")).toBeNull();

    const attempts = [];
    for (let attempt = 0; attempt < 3; attempt += 1) {
      attempts.push((await call("/api/auth/register", { method: "POST", body: {} })).status);
    }
    expect(attempts).toEqual([422, 422, 429]);
  });

  it("serves Swagger UI outside production, without CORS headers when no origin is configured", async () => {
    const server = await start({ NODE_ENV: "development" });

    expect(server.output()).toContain("(docs: /docs)");
    expect((await request(server.origin, "/docs/")).status).toBe(200);
    const events = await request(server.origin, "/api/events", { headers: { Origin: FRONT_ORIGIN } });
    expect(events.status).toBe(200);
    expect(events.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("stops gracefully on SIGTERM: closes the HTTP server and the database pool, then exits 0", async () => {
    const server = await start({});
    expect((await request(server.origin, "/api/events")).status).toBe(200);

    const status = await server.stop("SIGTERM");

    expect(status).toMatchObject({ code: 0, signal: null });
    expect(status.output).toContain("SIGTERM received, shutting down.");
    expect(status.output).not.toContain("Failed to disconnect");
    await expect(request(server.origin, "/api/events")).rejects.toThrow();
  });
});
