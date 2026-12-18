import { Router } from "express";
import type { RequestHandler } from "express";
import type { EventController } from "./event.controller.js";

/** Middlewares guarding organizer routes: `requireAuth` (401) then `requireRole(ORGANIZER)` (403). */
export type OrganizerGuards = readonly [authenticate: RequestHandler, requireOrganizer: RequestHandler];

/**
 * `/events` (E1, E2, E4, E5). `identifyCaller` reads an optional access token on E2, so that a DRAFT is visible
 * to its organizer, without ever rejecting the request.
 */
export function createEventRouter(
  controller: EventController,
  organizerOnly: OrganizerGuards,
  identifyCaller: RequestHandler,
  writeLimiter?: RequestHandler,
): Router {
  const router = Router();
  const guardedWrite: RequestHandler[] =
    writeLimiter !== undefined ? [...organizerOnly, writeLimiter] : [...organizerOnly];

  router.get("/", controller.list);
  router.post("/", ...guardedWrite, controller.create);
  router.get("/:id", identifyCaller, controller.getById);
  router.patch("/:id", ...guardedWrite, controller.update);
  router.post("/:id/publish", ...guardedWrite, controller.publish);
  router.post("/:id/cancel", ...guardedWrite, controller.cancel);
  router.post("/:id/duplicate", ...guardedWrite, controller.duplicate);
  return router;
}

/** `/me/events` (E3). */
export function createMyEventsRouter(controller: EventController, organizerOnly: OrganizerGuards): Router {
  const router = Router();
  router.get("/", ...organizerOnly, controller.listMine);
  return router;
}

/** `/me/dashboard` (US27 / SCRUM-70). */
export function createMyDashboardRouter(controller: EventController, organizerOnly: OrganizerGuards): Router {
  const router = Router();
  router.get("/", ...organizerOnly, controller.dashboard);
  return router;
}
