import { createApp } from "./app.js";
import { loadEnv } from "./config/env.js";
import { createLogger } from "./lib/logger.js";
import { createPrismaClient } from "./lib/prisma.js";

const env = loadEnv();
const logger = createLogger({ level: env.LOG_LEVEL });
const prisma = createPrismaClient(env.DATABASE_URL);
const exposeDocs = env.NODE_ENV !== "production";
const app = createApp({
  prisma,
  jwtSecret: env.JWT_SECRET,
  logger,
  security: {
    corsOrigins: env.CORS_ORIGIN,
    authRateLimit: { limit: env.AUTH_RATE_LIMIT_MAX, windowMs: env.AUTH_RATE_LIMIT_WINDOW_MS },
    sensitiveRateLimit: {
      limit: env.SENSITIVE_RATE_LIMIT_MAX,
      windowMs: env.SENSITIVE_RATE_LIMIT_WINDOW_MS,
    },
    trustProxy: env.TRUST_PROXY,
    exposeDocs,
  },
});

const server = app.listen(env.PORT, (error) => {
  if (error) {
    logger.error("server.start_failed", { errorName: error.name, message: error.message });
    process.exit(1);
  }
  logger.info("server.listening", {
    port: env.PORT,
    nodeEnv: env.NODE_ENV,
    exposeDocs,
    message: `EventHub API listening on port ${env.PORT}${exposeDocs ? " (docs: /docs)" : ""}`,
  });
});

function shutdown(signal: NodeJS.Signals): void {
  logger.info("server.shutdown", { signal, message: `${signal} received, shutting down.` });
  server.close(() => {
    prisma
      .$disconnect()
      .catch((error: unknown) => {
        logger.error("server.db_disconnect_failed", {
          errorName: error instanceof Error ? error.name : "UnknownError",
        });
      })
      .finally(() => process.exit(0));
  });
}

process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);
