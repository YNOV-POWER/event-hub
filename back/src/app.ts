import express from "express";
import type { Express } from "express";
import swaggerUi from "swagger-ui-express";
import type { PrismaClient } from "../generated/prisma/client.js";
import { loadOpenApiDocument } from "./docs/openapi.js";
import { createErrorHandler } from "./http/middlewares/error-handler.js";
import { createHttpLogger } from "./http/middlewares/http-logger.js";
import {
  MetricsRegistry,
  PROMETHEUS_CONTENT_TYPE,
  createMetricsMiddleware,
} from "./http/middlewares/metrics.js";
import { notFoundHandler } from "./http/middlewares/not-found.js";
import { requestId } from "./http/middlewares/request-id.js";
import {
  apiSecurityHeaders,
  authenticatedRateLimiter,
  corsPolicy,
  docsSecurityHeaders,
  rateLimiter,
} from "./http/middlewares/security.js";
import type { RateLimitOptions } from "./http/middlewares/security.js";
import { createLogger } from "./lib/logger.js";
import type { Logger } from "./lib/logger.js";
import { ConsoleEventChangeNotifier } from "./modules/events/event-change.notifier.js";
import type { EventChangeNotifier } from "./modules/events/event-change.notifier.js";
import { EventController } from "./modules/events/event.controller.js";
import { PrismaEventRepository } from "./modules/events/event.repository.js";
import {
  createEventRouter,
  createMyDashboardRouter,
  createMyEventsRouter,
} from "./modules/events/event.routes.js";
import type { OrganizerGuards } from "./modules/events/event.routes.js";
import { EventService } from "./modules/events/event.service.js";
import { UserRole } from "../generated/prisma/enums.js";
import { AuthController } from "./modules/auth/auth.controller.js";
import { identifyCaller, requireAuth, requireRole } from "./modules/auth/auth.middleware.js";
import { createAuthRouter, createMeRouter } from "./modules/auth/auth.routes.js";
import { AuthService } from "./modules/auth/auth.service.js";
import { RegistrationController } from "./modules/registrations/registration.controller.js";
import { PrismaRegistrationRepository } from "./modules/registrations/registration.repository.js";
import { createRegistrationRouter } from "./modules/registrations/registration.routes.js";
import { RegistrationService } from "./modules/registrations/registration.service.js";

export const API_BASE_PATH = "/api";

/** Maximum size of a JSON request body. The largest one (an event, description up to 5000 characters) fits easily. */
export const JSON_BODY_LIMIT = "64kb";

export interface SecurityOptions {
  /** Origins allowed by CORS. Empty: no CORS header, same-origin calls only. */
  corsOrigins: readonly string[];
  /** Per-IP limit on `POST /auth/login` (failed attempts only) and `POST /auth/register`. */
  authRateLimit: RateLimitOptions;
  /** Per-authenticated-user limit on sensitive mutation routes (registrations, role upgrade, event mutations — US24). */
  sensitiveRateLimit: RateLimitOptions;
  /** Reverse proxies in front of the API, used to read the client IP from `X-Forwarded-For` (Express `trust proxy`). */
  trustProxy: number;
  /** Serves Swagger UI on `/docs`. Disabled in production. */
  exposeDocs: boolean;
}

const DEFAULT_SECURITY: SecurityOptions = {
  corsOrigins: [],
  authRateLimit: { limit: 10, windowMs: 15 * 60 * 1000 },
  sensitiveRateLimit: { limit: 30, windowMs: 60 * 1000 },
  trustProxy: 0,
  exposeDocs: true,
};

export interface AppDependencies {
  prisma: PrismaClient;
  jwtSecret: string;
  security?: Partial<SecurityOptions>;
  eventChangeNotifier?: EventChangeNotifier;
  logger?: Logger;
  metrics?: MetricsRegistry;
}

export function createApp({
  prisma,
  jwtSecret,
  security,
  eventChangeNotifier,
  logger,
  metrics,
}: AppDependencies): Express {
  const { corsOrigins, authRateLimit, sensitiveRateLimit, trustProxy, exposeDocs } = {
    ...DEFAULT_SECURITY,
    ...security,
  };
  const isTestEnv = process.env["NODE_ENV"] === "test" || process.env["VITEST"] === "true";
  const appLogger = logger ?? createLogger({ level: isTestEnv ? "silent" : "info" });
  const metricsRegistry = metrics ?? new MetricsRegistry();

  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", trustProxy);

  app.use(requestId);
  app.use(createHttpLogger(appLogger));
  app.use(createMetricsMiddleware(metricsRegistry));
  app.use(apiSecurityHeaders);
  if (corsOrigins.length > 0) {
    app.use(corsPolicy(corsOrigins));
  }
  app.use(express.json({ limit: JSON_BODY_LIMIT }));

  /** Operational healthcheck (US30 / SCRUM-75): verifies process liveness and PostgreSQL connectivity. */
  app.get("/health", async (_req, res) => {
    const uptimeSeconds = Math.floor(process.uptime());
    res.setHeader("Cache-Control", "no-store");
    try {
      await prisma.$queryRaw`SELECT 1`;
      res.status(200).json({ status: "ok", db: "up", uptimeSeconds });
    } catch (error) {
      appLogger.error("health.db_unreachable", {
        errorName: error instanceof Error ? error.name : "UnknownError",
      });
      res.status(503).json({ status: "error", db: "down", uptimeSeconds });
    }
  });

  /** Prometheus text metrics endpoint (US30 / SCRUM-75). */
  app.get("/metrics", (_req, res) => {
    res
      .status(200)
      .setHeader("Content-Type", PROMETHEUS_CONTENT_TYPE)
      .setHeader("Cache-Control", "no-store")
      .send(metricsRegistry.renderPrometheus());
  });

  if (exposeDocs) {
    app.use("/docs", docsSecurityHeaders, swaggerUi.serve, swaggerUi.setup(loadOpenApiDocument()));
  }

  const authService = new AuthService(prisma, jwtSecret);
  const authenticate = requireAuth(authService);
  const organizerOnly: OrganizerGuards = [authenticate, requireRole(UserRole.ORGANIZER)];

  const eventController = new EventController(
    new EventService(
      new PrismaEventRepository(prisma),
      undefined,
      eventChangeNotifier ?? new ConsoleEventChangeNotifier(appLogger),
    ),
  );
  app.use(
    `${API_BASE_PATH}/events`,
    createEventRouter(
      eventController,
      organizerOnly,
      identifyCaller(authService),
      authenticatedRateLimiter(sensitiveRateLimit),
    ),
  );
  app.use(`${API_BASE_PATH}/me/events`, createMyEventsRouter(eventController, organizerOnly));
  app.use(`${API_BASE_PATH}/me/dashboard`, createMyDashboardRouter(eventController, organizerOnly));

  const authController = new AuthController(authService);
  app.use(`${API_BASE_PATH}/auth`, createAuthRouter(authController, {
      // Only wrong credentials (401) stay counted: concurrent valid logins never lock the client out.
      login: rateLimiter(authRateLimit, { countedStatuses: [401] }),
      register: rateLimiter(authRateLimit),
    }));
  app.use(
    `${API_BASE_PATH}/me`,
    createMeRouter(authController, authenticate, authenticatedRateLimiter(sensitiveRateLimit)),
  );

  const registrationController = new RegistrationController(
    new RegistrationService(new PrismaRegistrationRepository(prisma)),
  );
  app.use(
    API_BASE_PATH,
    createRegistrationRouter(
      registrationController,
      authenticate,
      organizerOnly,
      authenticatedRateLimiter(sensitiveRateLimit),
    ),
  );

  app.use(notFoundHandler);
  app.use(createErrorHandler(appLogger));

  return app;
}
