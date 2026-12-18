import cors from "cors";
import type { RequestHandler } from "express";
import { ipKeyGenerator, rateLimit } from "express-rate-limit";
import helmet from "helmet";
import { TooManyRequestsError } from "../../errors/app-error.js";
import { findAuthUser } from "../../modules/auth/auth.middleware.js";
import { REQUEST_ID_HEADER } from "./request-id.js";

/**
 * Security headers for the JSON API: HSTS, `nosniff`, `Referrer-Policy: no-referrer`, no framing, and a CSP that
 * forbids loading anything, since the API never serves HTML.
 */
export const apiSecurityHeaders: RequestHandler = helmet({
  contentSecurityPolicy: {
    useDefaults: false,
    directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] },
  },
  xFrameOptions: { action: "deny" },
});

/**
 * Swagger UI needs to load its own scripts, styles and images: Helmet's default CSP (`'self'`) replaces the API one,
 * without `upgrade-insecure-requests` so that the docs keep working over plain HTTP in development.
 */
export const docsSecurityHeaders: RequestHandler = helmet({
  contentSecurityPolicy: { directives: { upgradeInsecureRequests: null } },
});

/**
 * CORS restricted to an allowlist of exact origins. With an empty list no CORS header is ever sent, so browsers only
 * allow same-origin calls. Authentication uses a Bearer header, not cookies: credentials are never allowed.
 */
export function corsPolicy(allowedOrigins: readonly string[]): RequestHandler {
  return cors({
    origin: [...allowedOrigins],
    methods: ["GET", "POST", "PATCH", "DELETE"],
    allowedHeaders: ["Authorization", "Content-Type", REQUEST_ID_HEADER, "Idempotency-Key"],
    exposedHeaders: [REQUEST_ID_HEADER, "Location", "Retry-After", "RateLimit", "RateLimit-Policy"],
    credentials: false,
    maxAge: 600,
  });
}

export interface RateLimitOptions {
  /** Requests allowed per client IP and per window. */
  limit: number;
  windowMs: number;
}

export interface RateLimiterCounting {
  /**
   * When set, a finished request stays counted only if its response has one of these statuses; any other response,
   * including the limiter's own `429`, releases its hit. Requests still in flight always count. Without it, every
   * request counts until the end of the window.
   */
  countedStatuses?: readonly number[];
}

/**
 * Per-IP limiter for unauthenticated, brute-forceable routes. Over the limit: `429 TOO_MANY_REQUESTS` (Problem Details)
 * with `Retry-After` and the `RateLimit` / `RateLimit-Policy` headers.
 *
 * `countedStatuses` keeps only real failures (e.g. `401` on login) in the window. A hit is taken when a request
 * arrives and released when its response ends with another status, so a burst of valid logins can briefly exceed the
 * limit while in flight: the `429` answered then is released too, and the client is not locked out once the burst has
 * passed. Without it, express-rate-limit's `skipSuccessfulRequests` keeps every `429` counted (status >= 400), which
 * locked a client for the whole window after a connection peak.
 */
export function rateLimiter(
  { limit, windowMs }: RateLimitOptions,
  { countedStatuses }: RateLimiterCounting = {},
): RequestHandler {
  return rateLimit({
    windowMs,
    limit,
    ...(countedStatuses === undefined
      ? {}
      : {
          skipSuccessfulRequests: true,
          requestWasSuccessful: (_req, res) => !countedStatuses.includes(res.statusCode),
        }),
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: (_req, _res, next) => {
      next(new TooManyRequestsError());
    },
  });
}

/**
 * Per-authenticated-user limiter for sensitive mutation routes (registrations, role upgrade, event mutations — US24).
 * Must be mounted after `requireAuth`. Keying by `userId` avoids false positives across users sharing a NAT/campus IP
 * while blocking a single user flooding sensitive mutations with `429 TOO_MANY_REQUESTS` + `Retry-After`.
 */
export function authenticatedRateLimiter({ limit, windowMs }: RateLimitOptions): RequestHandler {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    keyGenerator: (req, res) => {
      const authUser = findAuthUser(res);
      if (authUser !== null) {
        return `user:${authUser.id}`;
      }
      return ipKeyGenerator(req.ip ?? "unknown");
    },
    handler: (_req, _res, next) => {
      next(new TooManyRequestsError());
    },
  });
}
