import type { components, operations } from "./generated/schema";
import { generateUuid, http, httpText } from "./http";

// Types dérivés directement du contrat OpenAPI généré (`src/api/generated/schema.d.ts`)
export type EventCategory = components["schemas"]["EventCategory"];
export type EventStatus = components["schemas"]["EventStatus"];
export type UserRole = components["schemas"]["UserRole"];
export type RegistrationStatus = components["schemas"]["RegistrationStatus"];
export type OrganizerSummary = components["schemas"]["OrganizerSummary"];
export type EventItem = components["schemas"]["Event"];
export type PaginationMeta = components["schemas"]["PaginationMeta"];
export type EventListResponse = components["schemas"]["EventListResponse"];
export type EventResponse = components["schemas"]["EventResponse"];
export type CreateRegistrationDto = components["schemas"]["CreateRegistrationRequest"];
export type Registration = components["schemas"]["Registration"];
export type RegistrationResponse = components["schemas"]["RegistrationResponse"];
export type MyRegistrationEventSummary = components["schemas"]["MyRegistrationEventSummary"];
export type MyRegistrationItem = components["schemas"]["MyRegistrationItem"];
export type MyRegistrationsResponse = components["schemas"]["MyRegistrationsResponse"];
export type RegisterAccountDto = components["schemas"]["RegisterAccountRequest"];
export type LoginDto = components["schemas"]["LoginRequest"];
export type LoginUser = components["schemas"]["LoginUser"];
export type LoginResult = components["schemas"]["LoginResult"];
export type LoginResponse = components["schemas"]["LoginResponse"];
export type CreateEventDto = components["schemas"]["CreateEventRequest"];
export type UpdateEventDto = components["schemas"]["UpdateEventRequest"];
export type EventRegistrant = components["schemas"]["EventRegistrant"];
export type EventRegistrantsResponse = components["schemas"]["EventRegistrantsResponse"];
export type OrganizerDashboardMetrics = components["schemas"]["OrganizerDashboardMetrics"];
export type OrganizerDashboardHighlights = components["schemas"]["OrganizerDashboardHighlights"];
export type OrganizerDashboard = components["schemas"]["OrganizerDashboard"];
export type OrganizerDashboardResponse = components["schemas"]["OrganizerDashboardResponse"];
export type User = components["schemas"]["User"];
export type UserResponse = components["schemas"]["UserResponse"];
export type ErrorCode = components["schemas"]["ErrorCode"];
export type ProblemDetails = components["schemas"]["Problem"];

export type EventSort = NonNullable<
  NonNullable<operations["listEvents"]["parameters"]["query"]>["sort"]
>;

export type EventListQuery = NonNullable<operations["listEvents"]["parameters"]["query"]>;

export type MyEventListQuery = NonNullable<operations["listMyEvents"]["parameters"]["query"]>;

export type MyRegistrationsQuery = NonNullable<
  operations["listMyRegistrations"]["parameters"]["query"]
>;

export type EventRegistrantsQuery = NonNullable<
  operations["listEventRegistrations"]["parameters"]["query"]
>;

export function extractFilenameFromContentDisposition(header: string | null): string | null {
  if (!header) return null;
  const quoted = /filename="([^"]+)"/i.exec(header);
  if (quoted?.[1]) return quoted[1];
  const unquoted = /filename=([^;\s]+)/i.exec(header);
  return unquoted?.[1] ?? null;
}

export interface MutationOptions {
  idempotencyKey?: string;
  preferExample?: string;
}

/**
 * Client d'API typé dont les méthodes reprennent exactement les `operationId` de la spec OpenAPI.
 */
export const api = {
  /** E1 — GET /events (operationId: listEvents) */
  listEvents(query: EventListQuery = {}, signal?: AbortSignal): Promise<EventListResponse> {
    return http<EventListResponse>("/events", {
      method: "GET",
      query: {
        page: query.page,
        pageSize: query.pageSize,
        from: query.from,
        to: query.to,
        category: query.category,
        q: query.q,
        sort: query.sort,
      },
      signal,
    });
  },

  /** E2 — GET /events/{id} (operationId: getEvent) */
  getEvent(id: string, signal?: AbortSignal): Promise<EventResponse> {
    return http<EventResponse>(`/events/${encodeURIComponent(id)}`, {
      method: "GET",
      signal,
    });
  },

  /** E3 (US05) — GET /me/events (operationId: listMyEvents) */
  listMyEvents(query: MyEventListQuery = {}, signal?: AbortSignal): Promise<EventListResponse> {
    return http<EventListResponse>("/me/events", {
      method: "GET",
      query: {
        page: query.page,
        pageSize: query.pageSize,
        status: query.status,
        sort: query.sort,
      },
      signal,
    });
  },

  /** US27 — GET /me/dashboard (operationId: getOrganizerDashboard) */
  getOrganizerDashboard(signal?: AbortSignal): Promise<OrganizerDashboardResponse> {
    return http<OrganizerDashboardResponse>("/me/dashboard", {
      method: "GET",
      signal,
    });
  },

  /** E4 (US05) — POST /events (operationId: createEvent) */
  createEvent(dto: CreateEventDto, options: MutationOptions = {}): Promise<EventResponse> {
    return http<EventResponse>("/events", {
      method: "POST",
      body: dto,
      idempotencyKey: options.idempotencyKey ?? generateUuid(),
    });
  },

  /** E5 (US07) — PATCH /events/{id} (operationId: updateEvent) */
  updateEvent(
    eventId: string,
    dto: UpdateEventDto,
    options: MutationOptions = {},
  ): Promise<EventResponse> {
    return http<EventResponse>(`/events/${encodeURIComponent(eventId)}`, {
      method: "PATCH",
      body: dto,
      idempotencyKey: options.idempotencyKey ?? generateUuid(),
    });
  },

  /** E6 (US06) — POST /events/{id}/publish (operationId: publishEvent) */
  publishEvent(eventId: string, options: MutationOptions = {}): Promise<EventResponse> {
    const headers: Record<string, string> = {};
    if (options.preferExample) {
      headers["Prefer"] = `example=${options.preferExample}`;
    }
    return http<EventResponse>(`/events/${encodeURIComponent(eventId)}/publish`, {
      method: "POST",
      idempotencyKey: options.idempotencyKey ?? generateUuid(),
      headers,
    });
  },

  /** E7 (US08) — POST /events/{id}/cancel (operationId: cancelEvent) */
  cancelEvent(eventId: string, options: MutationOptions = {}): Promise<EventResponse> {
    const headers: Record<string, string> = {};
    if (options.preferExample) {
      headers["Prefer"] = `example=${options.preferExample}`;
    }
    return http<EventResponse>(`/events/${encodeURIComponent(eventId)}/cancel`, {
      method: "POST",
      idempotencyKey: options.idempotencyKey ?? generateUuid(),
      headers,
    });
  },

  /** US26 — POST /events/{id}/duplicate (operationId: duplicateEvent) */
  duplicateEvent(eventId: string, options: MutationOptions = {}): Promise<EventResponse> {
    const headers: Record<string, string> = {};
    if (options.preferExample) {
      headers["Prefer"] = `example=${options.preferExample}`;
    }
    return http<EventResponse>(`/events/${encodeURIComponent(eventId)}/duplicate`, {
      method: "POST",
      idempotencyKey: options.idempotencyKey ?? generateUuid(),
      headers,
    });
  },

  /** US11 — POST /events/{id}/registrations (operationId: registerToEvent) */
  registerToEvent(
    eventId: string,
    dto?: CreateRegistrationDto,
    options: MutationOptions = {},
  ): Promise<RegistrationResponse> {
    const headers: Record<string, string> = {};
    if (options.preferExample) {
      headers["Prefer"] = `example=${options.preferExample}`;
    }
    return http<RegistrationResponse>(`/events/${encodeURIComponent(eventId)}/registrations`, {
      method: "POST",
      body: dto,
      idempotencyKey: options.idempotencyKey ?? generateUuid(),
      headers,
    });
  },

  /** US13 — DELETE /events/{id}/registrations/me (operationId: cancelMyRegistration) */
  cancelMyRegistration(eventId: string): Promise<void> {
    return http<void>(`/events/${encodeURIComponent(eventId)}/registrations/me`, {
      method: "DELETE",
    });
  },

  /** US14 — GET /me/registrations (operationId: listMyRegistrations) */
  listMyRegistrations(
    signal?: AbortSignal,
    query: MyRegistrationsQuery = {},
  ): Promise<MyRegistrationsResponse> {
    return http<MyRegistrationsResponse>("/me/registrations", {
      method: "GET",
      query: {
        page: query.page,
        pageSize: query.pageSize,
        status: query.status,
        timeframe: query.timeframe,
      },
      signal,
    });
  },

  /** US15 — GET /events/{id}/registrations (operationId: listEventRegistrations) */
  listEventRegistrations(
    eventId: string,
    query: EventRegistrantsQuery = {},
    signal?: AbortSignal,
  ): Promise<EventRegistrantsResponse> {
    return http<EventRegistrantsResponse>(`/events/${encodeURIComponent(eventId)}/registrations`, {
      method: "GET",
      query: {
        page: query.page,
        pageSize: query.pageSize,
        status: query.status,
      },
      signal,
    });
  },

  /** US23 — GET /events/{id}/registrations/export (operationId: exportEventRegistrationsCsv) */
  async exportEventRegistrationsCsv(
    eventId: string,
    status?: string,
    signal?: AbortSignal,
  ): Promise<{ csv: string; filename: string | null }> {
    const result = await httpText(
      `/events/${encodeURIComponent(eventId)}/registrations/export`,
      {
        method: "GET",
        query: { status },
        signal,
      },
    );
    return {
      csv: result.text,
      filename: extractFilenameFromContentDisposition(result.contentDisposition),
    };
  },

  /** A1 (US01) — POST /auth/register (operationId: registerAccount) */
  registerAccount(
    dto: RegisterAccountDto,
    options: MutationOptions = {},
  ): Promise<UserResponse> {
    const headers: Record<string, string> = {};
    if (options.preferExample) {
      headers["Prefer"] = `example=${options.preferExample}`;
    }
    return http<UserResponse>("/auth/register", {
      method: "POST",
      body: dto,
      idempotencyKey: options.idempotencyKey ?? generateUuid(),
      headers,
    });
  },

  /** A2 (US02) — POST /auth/login (operationId: login) */
  login(dto: LoginDto): Promise<LoginResponse> {
    return http<LoginResponse>("/auth/login", {
      method: "POST",
      body: dto,
      skipUnauthorizedHandler: true,
    });
  },

  /** A3 (US02/US03) — GET /me (operationId: getCurrentUser) */
  getMe(signal?: AbortSignal): Promise<UserResponse> {
    return http<UserResponse>("/me", {
      method: "GET",
      signal,
    });
  },

  /** US22 — POST /me/organizer-role (operationId: grantOrganizerRole) */
  grantOrganizerRole(options: MutationOptions = {}): Promise<LoginResponse> {
    return http<LoginResponse>("/me/organizer-role", {
      method: "POST",
      idempotencyKey: options.idempotencyKey ?? generateUuid(),
    });
  },
};
