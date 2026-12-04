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
): Router {
  const router = Router();
  router.get("/", controller.list);
  router.post("/", ...organizerOnly, controller.create);
  router.get("/:id", identifyCaller, controller.getById);
  router.patch("/:id", ...organizerOnly, controller.update);
  return router;
}

/** `/me/events` (E3). */
export function createMyEventsRouter(controller: EventController, organizerOnly: OrganizerGuards): Router {
  const router = Router();
  router.get("/", ...organizerOnly, controller.listMine);
  return router;
}
