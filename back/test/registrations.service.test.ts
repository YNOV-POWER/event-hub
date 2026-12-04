import { describe, expect, it } from "vitest";
import { EventCategory, EventStatus, RegistrationStatus } from "../generated/prisma/enums.js";
import { loadOpenApiDocument } from "../src/docs/openapi.js";
import {
  AlreadyRegisteredError,
  EventFullError,
  ForbiddenError,
  InvalidQueryParamError,
  NotFoundError,
  RegistrationClosedError,
  ValidationError,
} from "../src/errors/app-error.js";
import type {
  LockedEventSnapshot,
  MyRegistrationsCriteria,
  MyRegistrationsPage,
  RegistrationRecord,
} from "../src/modules/registrations/registration.model.js";
import { parseListMyRegistrationsQuery } from "../src/modules/registrations/registration.query.js";
import type {
  EventRegistrationTx,
  RegistrationRepository,
} from "../src/modules/registrations/registration.repository.js";
import { parseCreateRegistrationBody } from "../src/modules/registrations/registration.schema.js";
import { RegistrationService } from "../src/modules/registrations/registration.service.js";

const ORGANIZER_ID = "00000000-0000-4000-8100-000000000001";
const USER_A = "00000000-0000-4000-8100-000000000003";
const USER_B = "00000000-0000-4000-8100-000000000004";
const EVENT_ID = "00000000-0000-4000-8200-000000000001";
const FIXED_NOW = new Date("2026-12-04T10:00:00.000Z");

class InMemoryRegistrationRepository implements RegistrationRepository {
  readonly events = new Map<string, LockedEventSnapshot & { title: string; location: string }>();
  readonly rows: RegistrationRecord[] = [];
  private seq = 1;

  async withLockedEvent<T>(
    eventId: string,
    work: (event: LockedEventSnapshot | null, tx: EventRegistrationTx) => Promise<T>,
  ): Promise<T> {
    const event = this.events.get(eventId) ?? null;
    const tx: EventRegistrationTx = {
      findByUser: (userId) =>
        Promise.resolve(this.rows.find((r) => r.eventId === eventId && r.userId === userId) ?? null),
      countConfirmed: () =>
        Promise.resolve(
          this.rows.filter((r) => r.eventId === eventId && r.status === RegistrationStatus.CONFIRMED).length,
        ),
      createConfirmed: (userId, now) => {
        const record: RegistrationRecord = {
          id: `00000000-0000-4000-8300-${String(this.seq++).padStart(12, "0")}`,
          eventId,
          userId,
          status: RegistrationStatus.CONFIRMED,
          position: null,
          createdAt: now,
          updatedAt: now,
        };
        this.rows.push(record);
        return Promise.resolve(record);
      },
      reactivateAsConfirmed: (registrationId, now) => {
        const record = this.rows.find((r) => r.id === registrationId);
        if (record === undefined) {
          return Promise.reject(new Error("Missing registration."));
        }
        record.status = RegistrationStatus.CONFIRMED;
        record.position = null;
        record.createdAt = now;
        record.updatedAt = now;
        return Promise.resolve({ ...record });
      },
      cancel: (registrationId) => {
        const record = this.rows.find((r) => r.id === registrationId);
        if (record !== undefined) {
          record.status = RegistrationStatus.CANCELLED;
          record.position = null;
          record.updatedAt = FIXED_NOW;
        }
        return Promise.resolve();
      },
    };
    return work(event, tx);
  }

  findByUser(criteria: MyRegistrationsCriteria): Promise<MyRegistrationsPage> {
    const userRows = this.rows.filter((r) => r.userId === criteria.userId);
    const items = userRows.map((r) => {
      const event = this.events.get(r.eventId)!;
      return {
        id: r.id,
        eventId: r.eventId,
        status: r.status,
        position: r.position,
        promotedAt: null,
        createdAt: r.createdAt,
        event: {
          id: event.id,
          title: event.title,
          description: "",
          category: EventCategory.WORKSHOP,
          location: event.location,
          startsAt: event.startsAt,
          endsAt: event.endsAt,
          status: event.status,
        },
      };
    });
    return Promise.resolve({
      items: items.slice(criteria.offset, criteria.offset + criteria.limit),
      total: items.length,
    });
  }
}

function createPublishedEvent(overrides: Partial<LockedEventSnapshot> = {}) {
  return {
    id: EVENT_ID,
    title: "TypeScript Workshop",
    location: "Lyon",
    status: EventStatus.PUBLISHED,
    startsAt: new Date("2026-12-10T18:00:00.000Z"),
    endsAt: new Date("2026-12-10T21:00:00.000Z"),
    capacity: 1,
    organizerId: ORGANIZER_ID,
    ...overrides,
  };
}

describe("RegistrationService (unit)", () => {
  it("registers a participant, blocks duplicate (409) and enforces capacity (409 EVENT_FULL)", async () => {
    const repo = new InMemoryRegistrationRepository();
    repo.events.set(EVENT_ID, createPublishedEvent({ capacity: 1 }));
    const service = new RegistrationService(repo, () => FIXED_NOW);

    const created = await service.registerToEvent(EVENT_ID, USER_A);
    expect(created.status).toBe(RegistrationStatus.CONFIRMED);
    expect(created.position).toBeNull();

    await expect(service.registerToEvent(EVENT_ID, USER_A)).rejects.toBeInstanceOf(AlreadyRegisteredError);
    await expect(service.registerToEvent(EVENT_ID, USER_B)).rejects.toBeInstanceOf(EventFullError);
  });

  it("rejects an organizer trying to register on their own event with 403 FORBIDDEN", async () => {
    const repo = new InMemoryRegistrationRepository();
    repo.events.set(EVENT_ID, createPublishedEvent());
    const service = new RegistrationService(repo, () => FIXED_NOW);

    await expect(service.registerToEvent(EVENT_ID, ORGANIZER_ID)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("hides another organizer's DRAFT as 404 NOT_FOUND and rejects started/cancelled events as 422 REGISTRATION_CLOSED", async () => {
    const repo = new InMemoryRegistrationRepository();
    const service = new RegistrationService(repo, () => FIXED_NOW);

    repo.events.set(EVENT_ID, createPublishedEvent({ status: EventStatus.DRAFT }));
    await expect(service.registerToEvent(EVENT_ID, USER_A)).rejects.toBeInstanceOf(NotFoundError);

    repo.events.set(EVENT_ID, createPublishedEvent({ status: EventStatus.CANCELLED }));
    await expect(service.registerToEvent(EVENT_ID, USER_A)).rejects.toBeInstanceOf(RegistrationClosedError);

    repo.events.set(
      EVENT_ID,
      createPublishedEvent({
        startsAt: new Date("2026-12-04T09:00:00.000Z"),
        endsAt: new Date("2026-12-04T12:00:00.000Z"),
      }),
    );
    await expect(service.registerToEvent(EVENT_ID, USER_A)).rejects.toBeInstanceOf(RegistrationClosedError);
  });

  it("cancels idempotently and allows re-registration when a seat is free", async () => {
    const repo = new InMemoryRegistrationRepository();
    repo.events.set(EVENT_ID, createPublishedEvent({ capacity: 1 }));
    const service = new RegistrationService(repo, () => FIXED_NOW);

    await service.registerToEvent(EVENT_ID, USER_A);
    await service.cancelMyRegistration(EVENT_ID, USER_A);
    await service.cancelMyRegistration(EVENT_ID, USER_A);

    const reactivated = await service.registerToEvent(EVENT_ID, USER_A);
    expect(reactivated.status).toBe(RegistrationStatus.CONFIRMED);
    expect(repo.rows).toHaveLength(1);
  });
});

describe("Registration schemas & query parsers", () => {
  it("accepts undefined, empty object or valid Front fields and rejects unknown fields with 422", () => {
    expect(parseCreateRegistrationBody(undefined)).toEqual({});
    expect(parseCreateRegistrationBody({})).toEqual({});
    expect(
      parseCreateRegistrationBody({
        participantName: "  Ada Lovelace ",
        email: "ADA@example.com",
        notes: "Front form payload",
      }),
    ).toEqual({
      participantName: "Ada Lovelace",
      email: "ada@example.com",
      notes: "Front form payload",
    });

    expect(() => parseCreateRegistrationBody({ userId: USER_A })).toThrow(ValidationError);
  });

  it("validates GET /me/registrations query params and rejects unknown params with 400", () => {
    expect(parseListMyRegistrationsQuery({})).toEqual({
      page: 1,
      pageSize: 20,
      statuses: undefined,
      timeframe: "all",
    });

    expect(
      parseListMyRegistrationsQuery({
        page: "2",
        pageSize: "5",
        status: "CONFIRMED,CANCELLED",
        timeframe: "upcoming",
      }),
    ).toEqual({
      page: 2,
      pageSize: 5,
      statuses: [RegistrationStatus.CONFIRMED, RegistrationStatus.CANCELLED],
      timeframe: "upcoming",
    });

    expect(() => parseListMyRegistrationsQuery({ foo: "bar" })).toThrow(InvalidQueryParamError);
  });

  it("loads openapi.yaml cleanly with all registration paths", () => {
    const doc = loadOpenApiDocument() as { paths?: Record<string, unknown> };
    expect(doc.paths).toBeDefined();
    expect(doc.paths?.["/events/{id}/registrations"]).toBeDefined();
    expect(doc.paths?.["/events/{id}/registrations/me"]).toBeDefined();
    expect(doc.paths?.["/me/registrations"]).toBeDefined();
  });
});
