import type { Request, Response } from "express";
import { InvalidQueryParamError } from "../../errors/app-error.js";
import { parseBody } from "../../http/parse-body.js";
import { findAuthUser, getAuthUser } from "../auth/auth.middleware.js";
import { toEventResponse, toOrganizerDashboardResponse } from "./event.presenter.js";
import { parseListEventsQuery, parseListMyEventsQuery } from "./event.query.js";
import { createEventSchema, updateEventSchema } from "./event.schema.js";
import type { EventService, PaginatedEvents } from "./event.service.js";

function toEventListResponse(result: PaginatedEvents) {
  return {
    data: result.items.map(toEventResponse),
    meta: {
      page: result.page,
      pageSize: result.pageSize,
      totalItems: result.totalItems,
      totalPages: result.totalPages,
    },
  };
}

export class EventController {
  constructor(private readonly events: EventService) {}

  /** E1 — `GET /events` (US09). */
  readonly list = async (req: Request, res: Response): Promise<void> => {
    const params = parseListEventsQuery(req.query);
    const result = await this.events.listPublished(params);
    res.status(200).json(toEventListResponse(result));
  };

  /** E2 — `GET /events/{id}` (US10). Mounted behind `identifyCaller`: a DRAFT is only visible to its organizer. */
  readonly getById = async (req: Request<{ id: string }>, res: Response): Promise<void> => {
    const viewerId = findAuthUser(res)?.id ?? null;
    const event = await this.events.getVisibleById(req.params.id, viewerId);
    res.status(200).json({ data: toEventResponse(event) });
  };

  /** E4 — `POST /events` (US05). Mounted behind `requireAuth` and `requireRole(ORGANIZER)`. */
  readonly create = async (req: Request, res: Response): Promise<void> => {
    const input = parseBody(createEventSchema, req.body);
    const event = await this.events.createDraft(getAuthUser(res).id, input);
    res
      .status(201)
      .location(`${req.baseUrl}/${event.id}`)
      .json({ data: toEventResponse(event) });
  };

  /** E5 — `PATCH /events/{id}` (US07). Mounted behind `requireAuth` and `requireRole(ORGANIZER)`. */
  readonly update = async (req: Request<{ id: string }>, res: Response): Promise<void> => {
    const changes = parseBody(updateEventSchema, req.body);
    const event = await this.events.update(req.params.id, getAuthUser(res).id, changes);
    res.status(200).json({ data: toEventResponse(event) });
  };

  readonly publish = async (req: Request<{ id: string }>, res: Response): Promise<void> => {
    const event = await this.events.publish(req.params.id, getAuthUser(res).id);
    res.status(200).json({ data: toEventResponse(event) });
  };

  readonly cancel = async (req: Request<{ id: string }>, res: Response): Promise<void> => {
    const event = await this.events.cancel(req.params.id, getAuthUser(res).id);
    res.status(200).json({ data: toEventResponse(event) });
  };

  /** US26 (SCRUM-68) — `POST /events/{id}/duplicate`. Mounted behind `requireAuth` and `requireRole(ORGANIZER)`. */
  readonly duplicate = async (req: Request<{ id: string }>, res: Response): Promise<void> => {
    const event = await this.events.duplicate(req.params.id, getAuthUser(res).id);
    res
      .status(201)
      .location(`${req.baseUrl}/${event.id}`)
      .json({ data: toEventResponse(event) });
  };

  /** E3 — `GET /me/events` (US05). Mounted behind `requireAuth` and `requireRole(ORGANIZER)`. */
  readonly listMine = async (req: Request, res: Response): Promise<void> => {
    const params = parseListMyEventsQuery(req.query);
    const result = await this.events.listByOrganizer(getAuthUser(res).id, params);
    res.status(200).json(toEventListResponse(result));
  };

  /** US27 (SCRUM-70) — `GET /me/dashboard`. Mounted behind `requireAuth` and `requireRole(ORGANIZER)`. */
  readonly dashboard = async (req: Request, res: Response): Promise<void> => {
    const unknownKeys = Object.keys(req.query);
    if (unknownKeys.length > 0) {
      throw new InvalidQueryParamError(
        unknownKeys.map((field) => ({
          field,
          code: "UNKNOWN_FIELD",
          message: `${field} is not a supported query parameter.`,
        })),
      );
    }
    const result = await this.events.getOrganizerDashboard(getAuthUser(res).id);
    res.status(200).json({ data: toOrganizerDashboardResponse(result) });
  };
}
