import { afterEach, describe, expect, it, vi } from "vitest";
import { api, extractFilenameFromContentDisposition } from "@/api/client";
import { ApiError } from "@/api/errors";
import { configureHttpClient } from "@/api/http";
import {
  DEFAULT_FILTERS,
  parseFiltersFromSearchParams,
  toApiEventQuery,
} from "@/hooks/useEventFilters";
import {
  MOCK_EVENT_REGISTRANTS_RESPONSE,
  MOCK_ORGANIZER_DASHBOARD_RESPONSE,
  PUBLISHED_ORGANIZER_EVENT,
} from "@/mocks/fixtures";

describe("API Client & RFC 9457 error handling", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    configureHttpClient({ getToken: () => null, onUnauthorized: undefined });
  });

  it("envoie Authorization, X-Request-Id et Idempotency-Key sur les mutations", async () => {
    configureHttpClient({ getToken: () => "jwt-token-123" });
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          data: {
            id: "00000000-0000-4000-8300-000000000099",
            eventId: "00000000-0000-4000-8200-000000000001",
            status: "CONFIRMED",
            position: null,
            createdAt: "2026-11-23T14:30:00.000Z",
          },
        }),
        { status: 201, headers: { "Content-Type": "application/json" } },
      ),
    );

    await api.registerToEvent(
      "00000000-0000-4000-8200-000000000001",
      { participantName: "Ada", email: "ada@example.com" },
      { idempotencyKey: "idem-key-1" },
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0]!;
    const headers = init?.headers as Record<string, string>;
    expect(headers["Authorization"]).toBe("Bearer jwt-token-123");
    expect(headers["Idempotency-Key"]).toBe("idem-key-1");
    expect(headers["X-Request-Id"]).toMatch(/^cli_/);
  });

  it("convertit une réponse RFC 9457 422 en ApiError typée avec champs", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          type: "/problems/validation-failed",
          title: "Validation failed",
          status: 422,
          detail: "Request validation failed.",
          instance: "/api/auth/register",
          code: "VALIDATION_FAILED",
          requestId: "req_abc123",
          errors: [
            { field: "password", code: "MIN_LENGTH", message: "12 chars minimum" },
          ],
        }),
        {
          status: 422,
          headers: { "Content-Type": "application/problem+json" },
        },
      ),
    );

    await expect(
      api.registerAccount({
        displayName: "Ada",
        email: "ada@example.com",
        password: "short",
      }),
    ).rejects.toMatchObject({
      status: 422,
      code: "VALIDATION_FAILED",
      requestId: "req_abc123",
      errors: [{ field: "password", code: "MIN_LENGTH", message: "12 chars minimum" }],
    });
  });

  it("déclenche onUnauthorized lors d'une réponse 401", async () => {
    const onUnauthorized = vi.fn();
    configureHttpClient({ onUnauthorized });

    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          type: "/problems/unauthenticated",
          title: "Authentication required",
          status: 401,
          detail: "Token expired",
          instance: "/api/events/1/registrations",
          code: "UNAUTHENTICATED",
          requestId: "req_401",
        }),
        { status: 401, headers: { "Content-Type": "application/problem+json" } },
      ),
    );

    await expect(
      api.registerToEvent("1", { participantName: "Ada", email: "ada@example.com" }),
    ).rejects.toBeInstanceOf(ApiError);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it("supporte également le format legacy { error: { code, details } } du contrat v0.1", () => {
    const error = ApiError.fromHttpBody(422, {
      error: {
        code: "VALIDATION_FAILED",
        message: "Request validation failed.",
        status: 422,
        details: [{ field: "email", code: "INVALID_FORMAT", message: "Bad email" }],
        requestId: "req_legacy_1",
      },
    });

    expect(error.code).toBe("VALIDATION_FAILED");
    expect(error.requestId).toBe("req_legacy_1");
    expect(error.errors).toHaveLength(1);
    expect(error.errors[0]?.field).toBe("email");
  });

  it("n'appelle pas onUnauthorized sur un 401 de login et expose les nouvelles méthodes API", async () => {
    const onUnauthorized = vi.fn();
    configureHttpClient({ getToken: () => "jwt-org", onUnauthorized });

    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            type: "/problems/invalid-credentials",
            title: "Invalid credentials",
            status: 401,
            detail: "Bad credentials",
            code: "INVALID_CREDENTIALS",
            requestId: "req_login_401",
          }),
          { status: 401, headers: { "Content-Type": "application/problem+json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify(MOCK_ORGANIZER_DASHBOARD_RESPONSE), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ data: PUBLISHED_ORGANIZER_EVENT }), {
          status: 201,
          headers: { "Content-Type": "application/json" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ data: PUBLISHED_ORGANIZER_EVENT }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify(MOCK_EVENT_REGISTRANTS_RESPONSE), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      )
      .mockResolvedValueOnce(
        new Response("displayName,email\r\nAda,ada@example.com\r\n", {
          status: 200,
          headers: {
            "Content-Type": "text/csv; charset=utf-8",
            "Content-Disposition": 'attachment; filename="registrations-ts-workshop.csv"',
          },
        }),
      );

    await expect(
      api.login({ email: "ada@example.com", password: "wrong" }),
    ).rejects.toMatchObject({ status: 401, code: "INVALID_CREDENTIALS" });
    expect(onUnauthorized).not.toHaveBeenCalled();

    const dashboard = await api.getOrganizerDashboard();
    expect(dashboard.data.metrics.upcomingPublishedCount).toBe(5);

    const created = await api.createEvent({
      title: PUBLISHED_ORGANIZER_EVENT.title,
      description: PUBLISHED_ORGANIZER_EVENT.description,
      category: PUBLISHED_ORGANIZER_EVENT.category,
      location: PUBLISHED_ORGANIZER_EVENT.location,
      startsAt: PUBLISHED_ORGANIZER_EVENT.startsAt,
      endsAt: PUBLISHED_ORGANIZER_EVENT.endsAt,
      capacity: PUBLISHED_ORGANIZER_EVENT.capacity,
    });
    expect(created.data.id).toBe(PUBLISHED_ORGANIZER_EVENT.id);

    const updated = await api.updateEvent(PUBLISHED_ORGANIZER_EVENT.id, { capacity: 40 });
    expect(updated.data.id).toBe(PUBLISHED_ORGANIZER_EVENT.id);

    const registrants = await api.listEventRegistrations(PUBLISHED_ORGANIZER_EVENT.id, {
      page: 1,
      pageSize: 6,
    });
    expect(registrants.meta.totalItems).toBe(22);

    const exported = await api.exportEventRegistrationsCsv(PUBLISHED_ORGANIZER_EVENT.id);
    expect(exported.filename).toBe("registrations-ts-workshop.csv");
    expect(exported.csv).toContain("ada@example.com");

    const exportHeaders = fetchMock.mock.calls[5]![1]?.headers as Record<string, string>;
    expect(exportHeaders["Authorization"]).toBe("Bearer jwt-org");
    expect(extractFilenameFromContentDisposition(null)).toBeNull();
  });
});

describe("URL filters <-> OpenAPI query mapping", () => {
  it("parse les paramètres URL valides et ignore les catégories inconnues", () => {
    const params = new URLSearchParams(
      "q=TypeScript&category=WORKSHOP,INVALID,CONCERT&sort=-startsAt&page=2&dates=month",
    );
    const parsed = parseFiltersFromSearchParams(params);
    expect(parsed).toEqual({
      q: "TypeScript",
      categories: ["WORKSHOP", "CONCERT"],
      datePreset: "month",
      sort: "-startsAt",
      page: 2,
      pageSize: 9,
    });
  });

  it("n'envoie pas q à l'API si sa longueur est inférieure à 2 caractères", () => {
    const query = toApiEventQuery({ ...DEFAULT_FILTERS, q: "a" });
    expect(query.q).toBeUndefined();
  });

  it("envoie from dans le passé lorsque le preset 'all' est choisi", () => {
    const query = toApiEventQuery({ ...DEFAULT_FILTERS, datePreset: "all" });
    expect(query.from).toBe("2020-01-01T00:00:00Z");
  });
});
