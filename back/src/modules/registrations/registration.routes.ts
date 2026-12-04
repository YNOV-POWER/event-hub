import { Router } from "express";
import type { RequestHandler } from "express";
import type { OrganizerGuards } from "../events/event.routes.js";
import type { RegistrationController } from "./registration.controller.js";

export function createRegistrationRouter(
  controller: RegistrationController,
  authenticate: RequestHandler,
  organizerOnly: OrganizerGuards,
): Router {
  const router = Router();
  router.get("/events/:id/registrations/export", ...organizerOnly, controller.exportCsvByEvent);
  router.get("/events/:id/registrations", ...organizerOnly, controller.listByEvent);
  router.post("/events/:id/registrations", authenticate, controller.register);
  router.delete("/events/:id/registrations/me", authenticate, controller.cancelMine);
  router.get("/me/registrations", authenticate, controller.listMine);
  return router;
}
