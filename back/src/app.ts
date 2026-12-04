import express from "express";
import type { Express } from "express";
import swaggerUi from "swagger-ui-express";
import type { PrismaClient } from "../generated/prisma/client.js";
import { loadOpenApiDocument } from "./docs/openapi.js";
import { errorHandler } from "./http/middlewares/error-handler.js";
import { notFoundHandler } from "./http/middlewares/not-found.js";
import { requestId } from "./http/middlewares/request-id.js";
import { EventController } from "./modules/events/event.controller.js";
import { PrismaEventRepository } from "./modules/events/event.repository.js";
import { createEventRouter, createMyEventsRouter } from "./modules/events/event.routes.js";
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

export interface AppDependencies {
  prisma: PrismaClient;
  jwtSecret: string;
}

export function createApp({ prisma, jwtSecret }: AppDependencies): Express {
  const app = express();
  app.disable("x-powered-by");

  app.use(requestId);
  app.use(express.json());

  app.use("/docs", swaggerUi.serve, swaggerUi.setup(loadOpenApiDocument()));

  const authService = new AuthService(prisma, jwtSecret);
  const authenticate = requireAuth(authService);
  const organizerOnly: OrganizerGuards = [authenticate, requireRole(UserRole.ORGANIZER)];

  const eventController = new EventController(new EventService(new PrismaEventRepository(prisma)));
  app.use(`${API_BASE_PATH}/events`, createEventRouter(eventController, organizerOnly, identifyCaller(authService)));
  app.use(`${API_BASE_PATH}/me/events`, createMyEventsRouter(eventController, organizerOnly));

  const authController = new AuthController(authService);
  app.use(`${API_BASE_PATH}/auth`, createAuthRouter(authController));
  app.use(`${API_BASE_PATH}/me`, createMeRouter(authController, authenticate));

  const registrationController = new RegistrationController(
    new RegistrationService(new PrismaRegistrationRepository(prisma)),
  );
  app.use(
    API_BASE_PATH,
    createRegistrationRouter(registrationController, authenticate, organizerOnly),
  );

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
