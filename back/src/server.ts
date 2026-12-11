import { createApp } from "./app.js";
import { loadEnv } from "./config/env.js";
import { createPrismaClient } from "./lib/prisma.js";

const env = loadEnv();
const prisma = createPrismaClient(env.DATABASE_URL);
const exposeDocs = env.NODE_ENV !== "production";
const app = createApp({
  prisma,
  jwtSecret: env.JWT_SECRET,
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
    console.error("Failed to start the HTTP server.", error);
    process.exit(1);
  }
  console.info(`EventHub API listening on port ${env.PORT}${exposeDocs ? " (docs: /docs)" : ""}`);
});

function shutdown(signal: NodeJS.Signals): void {
  console.info(`${signal} received, shutting down.`);
  server.close(() => {
    prisma
      .$disconnect()
      .catch((error: unknown) => {
        console.error("Failed to disconnect from the database.", error);
      })
      .finally(() => process.exit(0));
  });
}

process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);
