import { createServer } from "node:http";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "../generated/prisma/client.js";
import { createApp } from "../src/app.js";
import {
  MetricsRegistry,
  PROMETHEUS_CONTENT_TYPE,
  normalizeMetricRoute,
} from "../src/http/middlewares/metrics.js";
import { createLogger } from "../src/lib/logger.js";
import { createPrismaClient } from "../src/lib/prisma.js";
import { DATABASE_URL, TEST_JWT_SECRET } from "./support/http.js";

describe("Structured logging & metrics (US30 / SCRUM-75)", () => {
  describe("JsonLogger & route normalization (unit)", () => {
    it("respects log level thresholds and redacts sensitive fields", () => {
      const out: string[] = [];
      const err: string[] = [];
      const logger = createLogger({
        level: "warn",
        writeOut: (line) => out.push(line),
        writeErr: (line) => err.push(line),
        now: () => new Date("2026-12-11T12:00:00.000Z"),
      });

      logger.debug("ignored.debug");
      logger.info("ignored.info");
      logger.warn("auth.suspect", {
        requestId: "req_1",
        authorization: "Bearer secret-jwt",
        password: "correct horse battery",
        email: "ada@example.com",
        nested: { accessToken: "tok_123", safe: "ok" },
      });
      logger.error("db.error", { cause: new Error("connection lost") });

      expect(out).toHaveLength(1);
      expect(err).toHaveLength(1);

      const warnEntry = JSON.parse(out[0]!) as Record<string, unknown>;
      expect(warnEntry).toEqual({
        timestamp: "2026-12-11T12:00:00.000Z",
        level: "warn",
        event: "auth.suspect",
        requestId: "req_1",
        authorization: "[REDACTED]",
        password: "[REDACTED]",
        email: "[REDACTED]",
        nested: { accessToken: "[REDACTED]", safe: "ok" },
      });

      const errorEntry = JSON.parse(err[0]!) as Record<string, unknown>;
      expect(errorEntry).toMatchObject({
        level: "error",
        event: "db.error",
        cause: { name: "Error", message: "connection lost" },
      });
    });

    it("normalizes UUID path segments and strips query strings for metric labels", () => {
      expect(
        normalizeMetricRoute("/api/events/00000000-0000-4000-8200-000000000001/registrations?page=2"),
      ).toBe("/api/events/:id/registrations");
      expect(normalizeMetricRoute("/api/events/")).toBe("/api/events");
      expect(normalizeMetricRoute("/health")).toBe("/health");
    });
  });

  describe("HTTP logging, /health and /metrics (PostgreSQL integration)", () => {
    let prisma: PrismaClient;
    let server: Server;
    let origin = "";
    const outLogs: string[] = [];
    const errLogs: string[] = [];
    let metrics: MetricsRegistry;

    beforeAll(async () => {
      prisma = createPrismaClient(DATABASE_URL);
      metrics = new MetricsRegistry();
      const logger = createLogger({
        level: "info",
        writeOut: (line) => outLogs.push(line),
        writeErr: (line) => errLogs.push(line),
      });
      const app = createApp({
        prisma,
        jwtSecret: TEST_JWT_SECRET,
        logger,
        metrics,
      });
      server = createServer(app);
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    });

    afterAll(async () => {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
      await prisma.$disconnect();
    });

    it("exposes GET /health with live PostgreSQL check and no-store cache control", async () => {
      const res = await fetch(`${origin}/health`);
      const body = (await res.json()) as { status: string; db: string; uptimeSeconds: number };

      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(body.status).toBe("ok");
      expect(body.db).toBe("up");
      expect(body.uptimeSeconds).toBeGreaterThanOrEqual(0);
    });

    it("emits one structured JSON log per HTTP request without leaking Bearer tokens or query strings", async () => {
      outLogs.length = 0;

      const res = await fetch(`${origin}/api/events?q=secret-search`, {
        headers: { Authorization: "Bearer super-secret-token-value" },
      });
      expect(res.status).toBe(200);
      const requestId = res.headers.get("x-request-id");

      const httpLogLine = outLogs.find((line) => line.includes(requestId!));
      expect(httpLogLine).toBeDefined();
      expect(httpLogLine).not.toContain("super-secret-token-value");
      expect(httpLogLine).not.toContain("secret-search");

      const parsed = JSON.parse(httpLogLine!) as Record<string, unknown>;
      expect(parsed).toMatchObject({
        level: "info",
        event: "http.request",
        requestId,
        method: "GET",
        path: "/api/events",
        status: 200,
      });
      expect(typeof parsed["durationMs"]).toBe("number");
      expect(parsed["durationMs"] as number).toBeGreaterThanOrEqual(0);
    });

    it("exposes Prometheus metrics on GET /metrics with normalized route labels", async () => {
      const sampleUuid = "00000000-0000-4000-8999-123456789012";
      await fetch(`${origin}/api/events/${sampleUuid}`);

      const metricsRes = await fetch(`${origin}/metrics`);
      const body = await metricsRes.text();

      expect(metricsRes.status).toBe(200);
      expect(metricsRes.headers.get("content-type")).toBe(PROMETHEUS_CONTENT_TYPE);
      expect(metricsRes.headers.get("cache-control")).toBe("no-store");
      expect(body).toContain("# TYPE http_requests_total counter");
      expect(body).toContain('http_requests_total{method="GET",route="/api/events/:id",status_class="4xx"} 1');
      expect(body).not.toContain(sampleUuid);
      expect(body).toContain("# TYPE http_request_duration_ms histogram");
      expect(body).toContain('http_request_duration_ms_count{method="GET",route="/api/events/:id"} 1');
      expect(body).toContain("process_uptime_seconds ");
      expect(body).toContain("process_resident_memory_bytes ");
    });
  });
});
