import type { RequestHandler } from "express";
import type { Logger } from "../../lib/logger.js";
import { findAuthUser } from "../../modules/auth/auth.middleware.js";

/**
 * Logs one structured JSON line per finished HTTP request with correlation `requestId`,
 * route path (query string stripped), HTTP status, latency in milliseconds and optional `userId`.
 * Never logs headers, credentials or request bodies (ADR 0002 / US30).
 */
export function createHttpLogger(logger: Logger): RequestHandler {
  return (req, res, next) => {
    const startNs = process.hrtime.bigint();

    res.on("finish", () => {
      const elapsedNs = process.hrtime.bigint() - startNs;
      const durationMs = Number((elapsedNs * 100n) / 1_000_000n) / 100;
      const path = req.originalUrl.split("?")[0] ?? req.originalUrl;
      const authUser = findAuthUser(res);
      const fields: Record<string, unknown> = {
        requestId: res.locals.requestId,
        method: req.method,
        path,
        status: res.statusCode,
        durationMs,
        ...(authUser !== null ? { userId: authUser.id } : {}),
      };

      if (res.statusCode >= 500) {
        logger.error("http.request", fields);
      } else if (res.statusCode >= 400) {
        logger.warn("http.request", fields);
      } else {
        logger.info("http.request", fields);
      }
    });

    next();
  };
}
