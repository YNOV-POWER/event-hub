import type { Request, Response } from "express";
import { getAuthUser } from "../auth/auth.middleware.js";
import {
  toEventRegistrantResponse,
  toMyRegistrationItemResponse,
  toRegistrationResponse,
} from "./registration.presenter.js";
import {
  parseExportEventRegistrationsQuery,
  parseListEventRegistrationsQuery,
  parseListMyRegistrationsQuery,
} from "./registration.query.js";
import { parseCreateRegistrationBody } from "./registration.schema.js";
import type { RegistrationService } from "./registration.service.js";

export class RegistrationController {
  constructor(private readonly registrations: RegistrationService) {}

  /** `POST /events/{id}/registrations`. */
  readonly register = async (req: Request<{ id: string }>, res: Response): Promise<void> => {
    parseCreateRegistrationBody(req.body);
    const { id: userId } = getAuthUser(res);
    const registration = await this.registrations.registerToEvent(req.params.id, userId);
    res.status(201).json({ data: toRegistrationResponse(registration) });
  };

  /** `DELETE /events/{id}/registrations/me`. */
  readonly cancelMine = async (req: Request<{ id: string }>, res: Response): Promise<void> => {
    const { id: userId } = getAuthUser(res);
    await this.registrations.cancelMyRegistration(req.params.id, userId);
    res.status(204).end();
  };

  /** `GET /me/registrations`. */
  readonly listMine = async (req: Request, res: Response): Promise<void> => {
    const params = parseListMyRegistrationsQuery(req.query);
    const { id: userId } = getAuthUser(res);
    const result = await this.registrations.listMyRegistrations(userId, params);
    res.status(200).json({
      data: result.items.map(toMyRegistrationItemResponse),
      meta: {
        page: result.page,
        pageSize: result.pageSize,
        totalItems: result.totalItems,
        totalPages: result.totalPages,
      },
    });
  };

  /** `GET /events/{id}/registrations`. */
  readonly listByEvent = async (req: Request<{ id: string }>, res: Response): Promise<void> => {
    const params = parseListEventRegistrationsQuery(req.query);
    const { id: organizerId } = getAuthUser(res);
    const result = await this.registrations.listEventRegistrations(
      req.params.id,
      organizerId,
      params,
    );
    res.status(200).json({
      data: result.items.map(toEventRegistrantResponse),
      meta: {
        page: result.page,
        pageSize: result.pageSize,
        totalItems: result.totalItems,
        totalPages: result.totalPages,
      },
    });
  };

  /** `GET /events/{id}/registrations/export`. */
  readonly exportCsvByEvent = async (
    req: Request<{ id: string }>,
    res: Response,
  ): Promise<void> => {
    const params = parseExportEventRegistrationsQuery(req.query);
    const { id: organizerId } = getAuthUser(res);
    const { filename, csv } = await this.registrations.exportEventRegistrationsCsv(
      req.params.id,
      organizerId,
      params,
    );
    res
      .status(200)
      .setHeader("Content-Type", "text/csv; charset=utf-8")
      .setHeader("Content-Disposition", `attachment; filename="${filename}"`)
      .setHeader("Cache-Control", "no-store")
      .send(csv);
  };
}
