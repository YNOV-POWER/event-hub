import { Router } from "express";
import type { RequestHandler } from "express";
import type { RegistrationController } from "./registration.controller.js";

export function createRegistrationRouter(
  controller: RegistrationController,
  authenticate: RequestHandler,
): Router {
  const router = Router();
  router.post("/events/:id/registrations", authenticate, controller.register);
  router.delete("/events/:id/registrations/me", authenticate, controller.cancelMine);
  router.get("/me/registrations", authenticate, controller.listMine);
  return router;
}
