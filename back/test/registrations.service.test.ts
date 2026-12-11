import { describe, expect, it } from "vitest";
import { EventCategory, EventStatus, RegistrationStatus } from "../generated/prisma/enums.js";
import { loadOpenApiDocument } from "../src/docs/openapi.js";
import {
  AlreadyRegisteredError,
  ForbiddenError,
  InvalidQueryParamError,
  NotFoundError,
  RegistrationClosedError,
  ValidationError,
} from "../src/errors/app-error.js";
import {
  escapeCsvCell,
  formatEventRegistrantsCsv,
  toCsvFilenameSlug,
} from "../src/modules/registrations/registration.csv.js";
import type {
  EventOwnershipSummary,
  EventRegistrantDetails,
  EventRegistrationsCriteria,
  EventRegistrationsPage,
  LockedEventSnapshot,
  MyRegistrationsCriteria,
  MyRegistrationsPage,
  RegistrationRecord,
} from "../src/modules/registrations/registration.model.js";
import {
  parseExportEventRegistrationsQuery,
  parseListEventRegistrationsQuery,
  parseListMyRegistrationsQuery,
} from "../src/modules/registrations/registration.query.js";
import type {
  EventRegistrationTx,
  RegistrationRepository,
} from "../src/modules/registrations/registration.repository.js";
import { parseCreateRegistrationBody } from "../src/modules/registrations/registration.schema.js";
import { RegistrationService } from "../src/modules/registrations/registration.service.js";

const ORGANIZER_ID = "00000000-0000-4000-8100-000000000001";
const USER_A = "00000000-0000-4000-8100-000000000003";
const USER_B = "00000000-0000-4000-8100-000000000004";
const USER_C = "00000000-0000-4000-8100-000000000005";
const EVENT_ID = "00000000-0000-4000-8200-000000000001";
const FIXED_NOW = new Date("2026-12-04T10:00:00.000Z");

class InMemoryRegistrationRepository implements RegistrationRepository {
  readonly events = new Map<string, LockedEventSnapshot & { title: string; location: string }>();
  readonly rows: RegistrationRecord[] = [];
  readonly users = new Map<string, { displayName: string; email: string }>();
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
      nextWaitlistPosition: () => {
        const positions = this.rows
          .filter((r) => r.eventId === eventId && r.status === RegistrationStatus.WAITLISTED && r.position !== null)
          .map((r) => r.position!);
        return Promise.resolve((positions.length > 0 ? Math.max(...positions) : 0) + 1);
      },
      createConfirmed: (userId, now) => {
        const record: RegistrationRecord = {
          id: `00000000-0000-4000-8300-${String(this.seq++).padStart(12, "0")}`,
          eventId,
          userId,
          status: RegistrationStatus.CONFIRMED,
          position: null,
          promotedAt: null,
          createdAt: now,
          updatedAt: now,
        };
        this.rows.push(record);
        return Promise.resolve(record);
      },
      createWaitlisted: (userId, position, now) => {
        const record: RegistrationRecord = {
          id: `00000000-0000-4000-8300-${String(this.seq++).padStart(12, "0")}`,
          eventId,
          userId,
          status: RegistrationStatus.WAITLISTED,
          position,
          promotedAt: null,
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
        record.promotedAt = null;
        record.createdAt = now;
        record.updatedAt = now;
        return Promise.resolve({ ...record });
      },
      reactivateAsWaitlisted: (registrationId, position, now) => {
        const record = this.rows.find((r) => r.id === registrationId);
        if (record === undefined) {
          return Promise.reject(new Error("Missing registration."));
        }
        record.status = RegistrationStatus.WAITLISTED;
        record.position = position;
        record.promotedAt = null;
        record.createdAt = now;
        record.updatedAt = now;
        return Promise.resolve({ ...record });
      },
      findNextWaitlisted: () => {
        const waitlisted = this.rows
          .filter((r) => r.eventId === eventId && r.status === RegistrationStatus.WAITLISTED)
          .sort((a, b) => (a.position ?? Infinity) - (b.position ?? Infinity));
        return Promise.resolve(waitlisted[0] ?? null);
      },
      promoteToConfirmed: (registrationId, promotedAt) => {
        const record = this.rows.find((r) => r.id === registrationId);
        if (record === undefined) {
          return Promise.reject(new Error("Missing registration."));
        }
        record.status = RegistrationStatus.CONFIRMED;
        record.position = null;
        record.promotedAt = promotedAt;
        record.updatedAt = promotedAt;
        return Promise.resolve({ ...record });
      },
      shiftWaitlistAfter: (removedPosition) => {
        for (const r of this.rows) {
          if (
            r.eventId === eventId &&
            r.status === RegistrationStatus.WAITLISTED &&
            r.position !== null &&
            r.position > removedPosition
          ) {
            r.position -= 1;
          }
        }
        return Promise.resolve();
      },
      cancel: (registrationId) => {
        const record = this.rows.find((r) => r.id === registrationId);
        if (record !== undefined) {
          record.status = RegistrationStatus.CANCELLED;
          record.position = null;
          record.promotedAt = null;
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
        promotedAt: r.promotedAt,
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

  findEventOwnership(eventId: string): Promise<EventOwnershipSummary | null> {
    const event = this.events.get(eventId);
    if (event === undefined) {
      return Promise.resolve(null);
    }
    return Promise.resolve({
      id: event.id,
      title: event.title,
      status: event.status,
      organizerId: event.organizerId,
    });
  }

  findByEvent(criteria: EventRegistrationsCriteria): Promise<EventRegistrationsPage> {
    const items = this.registrantsOf(criteria.eventId, criteria.statuses);
    return Promise.resolve({
      items: items.slice(criteria.offset, criteria.offset + criteria.limit),
      total: items.length,
    });
  }

  findAllByEvent(
    eventId: string,
    statuses: readonly RegistrationStatus[],
  ): Promise<EventRegistrantDetails[]> {
    return Promise.resolve(this.registrantsOf(eventId, statuses));
  }

  private registrantsOf(
    eventId: string,
    statuses: readonly RegistrationStatus[],
  ): EventRegistrantDetails[] {
    return this.rows
      .filter((r) => r.eventId === eventId && statuses.includes(r.status))
      .map((r) => {
        const user = this.users.get(r.userId) ?? {
          displayName: `User ${r.userId}`,
          email: `${r.userId}@example.com`,
        };
        return {
          id: r.id,
          userId: r.userId,
          displayName: user.displayName,
          email: user.email,
          status: r.status,
          position: r.position,
          createdAt: r.createdAt,
        };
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
  it("registers a participant, blocks duplicate (409) and enqueues overflow in FIFO waitlist (US20)", async () => {
    const repo = new InMemoryRegistrationRepository();
    repo.events.set(EVENT_ID, createPublishedEvent({ capacity: 1 }));
    const service = new RegistrationService(repo, () => FIXED_NOW);

    const created = await service.registerToEvent(EVENT_ID, USER_A);
    expect(created.status).toBe(RegistrationStatus.CONFIRMED);
    expect(created.position).toBeNull();

    await expect(service.registerToEvent(EVENT_ID, USER_A)).rejects.toBeInstanceOf(AlreadyRegisteredError);

    const wait1 = await service.registerToEvent(EVENT_ID, USER_B);
    expect(wait1.status).toBe(RegistrationStatus.WAITLISTED);
    expect(wait1.position).toBe(1);

    await expect(service.registerToEvent(EVENT_ID, USER_B)).rejects.toBeInstanceOf(AlreadyRegisteredError);

    const wait2 = await service.registerToEvent(EVENT_ID, USER_C);
    expect(wait2.status).toBe(RegistrationStatus.WAITLISTED);
    expect(wait2.position).toBe(2);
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

  it("promotes the first waitlisted user atomically when a confirmed seat is freed and shifts remaining positions (US21)", async () => {
    const repo = new InMemoryRegistrationRepository();
    repo.events.set(EVENT_ID, createPublishedEvent({ capacity: 1 }));
    const service = new RegistrationService(repo, () => FIXED_NOW);

    await service.registerToEvent(EVENT_ID, USER_A);
    await service.registerToEvent(EVENT_ID, USER_B);
    await service.registerToEvent(EVENT_ID, USER_C);

    await service.cancelMyRegistration(EVENT_ID, USER_A);

    const rowB = repo.rows.find((r) => r.userId === USER_B)!;
    const rowC = repo.rows.find((r) => r.userId === USER_C)!;
    expect(rowB.status).toBe(RegistrationStatus.CONFIRMED);
    expect(rowB.position).toBeNull();
    expect(rowB.promotedAt).toEqual(FIXED_NOW);
    expect(rowC.status).toBe(RegistrationStatus.WAITLISTED);
    expect(rowC.position).toBe(1);
  });

  it("shifts waitlist positions when a waitlisted participant cancels without promoting anyone", async () => {
    const repo = new InMemoryRegistrationRepository();
    repo.events.set(EVENT_ID, createPublishedEvent({ capacity: 1 }));
    const service = new RegistrationService(repo, () => FIXED_NOW);

    await service.registerToEvent(EVENT_ID, USER_A);
    await service.registerToEvent(EVENT_ID, USER_B);
    await service.registerToEvent(EVENT_ID, USER_C);

    await service.cancelMyRegistration(EVENT_ID, USER_B);

    const rowA = repo.rows.find((r) => r.userId === USER_A)!;
    const rowB = repo.rows.find((r) => r.userId === USER_B)!;
    const rowC = repo.rows.find((r) => r.userId === USER_C)!;
    expect(rowA.status).toBe(RegistrationStatus.CONFIRMED);
    expect(rowB.status).toBe(RegistrationStatus.CANCELLED);
    expect(rowB.position).toBeNull();
    expect(rowC.status).toBe(RegistrationStatus.WAITLISTED);
    expect(rowC.position).toBe(1);
  });

  it("does not promote waitlisted participants when cancelling on an already started event", async () => {
    const repo = new InMemoryRegistrationRepository();
    repo.events.set(EVENT_ID, createPublishedEvent({ capacity: 1 }));
    const service = new RegistrationService(repo, () => FIXED_NOW);

    await service.registerToEvent(EVENT_ID, USER_A);
    await service.registerToEvent(EVENT_ID, USER_B);

    repo.events.set(
      EVENT_ID,
      createPublishedEvent({
        capacity: 1,
        startsAt: new Date("2026-12-04T09:00:00.000Z"),
        endsAt: new Date("2026-12-04T12:00:00.000Z"),
      }),
    );

    await service.cancelMyRegistration(EVENT_ID, USER_A);

    const rowB = repo.rows.find((r) => r.userId === USER_B)!;
    expect(rowB.status).toBe(RegistrationStatus.WAITLISTED);
    expect(rowB.position).toBe(1);
    expect(rowB.promotedAt).toBeNull();
  });
});

const OTHER_ORGANIZER_ID = "00000000-0000-4000-8100-000000000002";
const ACTIVE_STATUSES = [RegistrationStatus.CONFIRMED, RegistrationStatus.WAITLISTED] as const;

describe("Organizer registrants view & CSV export (unit)", () => {
  async function createRepoWithRegistrants() {
    const repo = new InMemoryRegistrationRepository();
    repo.events.set(EVENT_ID, createPublishedEvent({ capacity: 2 }));
    repo.users.set(USER_A, { displayName: "Ada", email: "ada@example.com" });
    repo.users.set(USER_B, { displayName: "=cmd()", email: "hedy@example.com" });
    const service = new RegistrationService(repo, () => FIXED_NOW);
    await service.registerToEvent(EVENT_ID, USER_A);
    await service.registerToEvent(EVENT_ID, USER_B);
    return { repo, service };
  }

  it("lists registrants with pagination for the owning organizer only", async () => {
    const { service } = await createRepoWithRegistrants();

    const page = await service.listEventRegistrations(EVENT_ID, ORGANIZER_ID, {
      page: 2,
      pageSize: 1,
      statuses: ACTIVE_STATUSES,
    });
    expect(page.items).toHaveLength(1);
    expect(page.items[0]).toMatchObject({ userId: USER_B, email: "hedy@example.com" });
    expect(page).toMatchObject({ page: 2, pageSize: 1, totalItems: 2, totalPages: 2 });
  });

  it("rejects non-owners: 403 for another organizer, 404 for a DRAFT or unknown event", async () => {
    const { repo, service } = await createRepoWithRegistrants();
    const params = { page: 1, pageSize: 20, statuses: ACTIVE_STATUSES };

    await expect(
      service.listEventRegistrations(EVENT_ID, OTHER_ORGANIZER_ID, params),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      service.exportEventRegistrationsCsv(EVENT_ID, OTHER_ORGANIZER_ID, { statuses: ACTIVE_STATUSES }),
    ).rejects.toBeInstanceOf(ForbiddenError);

    repo.events.set(EVENT_ID, createPublishedEvent({ status: EventStatus.DRAFT }));
    await expect(
      service.listEventRegistrations(EVENT_ID, OTHER_ORGANIZER_ID, params),
    ).rejects.toBeInstanceOf(NotFoundError);

    await expect(
      service.listEventRegistrations("00000000-0000-4000-8200-999999999999", ORGANIZER_ID, params),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("exports a CSV with BOM, CRLF, slugged filename and neutralized formula cells", async () => {
    const { service } = await createRepoWithRegistrants();

    const { filename, csv } = await service.exportEventRegistrationsCsv(EVENT_ID, ORGANIZER_ID, {
      statuses: ACTIVE_STATUSES,
    });
    expect(filename).toBe("registrations-typescript-workshop.csv");
    expect(csv.startsWith("\uFEFF")).toBe(true);
    const lines = csv.replace("\uFEFF", "").trimEnd().split("\r\n");
    expect(lines[0]).toBe("displayName,email,status,position,createdAt");
    expect(lines).toHaveLength(3);
    expect(lines[2]).toContain("'=cmd()");
  });

  it("escapes CSV cells against formula injection and quotes separators", () => {
    expect(escapeCsvCell("=SUM(A1)")).toBe("'=SUM(A1)");
    expect(escapeCsvCell("+33600000000")).toBe("'+33600000000");
    expect(escapeCsvCell("@import")).toBe("'@import");
    expect(escapeCsvCell("  -rm")).toBe("'  -rm");
    expect(escapeCsvCell('a,"b"')).toBe('"a,""b"""');
    expect(escapeCsvCell("plain")).toBe("plain");
  });

  it("slugs event titles into safe CSV filenames", () => {
    expect(toCsvFilenameSlug("Café & Thé : Atelier !")).toBe("cafe-the-atelier");
    expect(toCsvFilenameSlug("***")).toBe("event");
  });

  it("formats an empty export as headers only", () => {
    expect(formatEventRegistrantsCsv([])).toBe(
      "\uFEFFdisplayName,email,status,position,createdAt\r\n",
    );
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

  it("validates GET /events/{id}/registrations[/export] query params with active statuses by default", () => {
    expect(parseListEventRegistrationsQuery({})).toEqual({
      page: 1,
      pageSize: 20,
      statuses: [RegistrationStatus.CONFIRMED, RegistrationStatus.WAITLISTED],
    });
    expect(
      parseListEventRegistrationsQuery({ page: "3", pageSize: "10", status: "CANCELLED,CANCELLED" }),
    ).toEqual({
      page: 3,
      pageSize: 10,
      statuses: [RegistrationStatus.CANCELLED],
    });
    expect(() => parseListEventRegistrationsQuery({ timeframe: "upcoming" })).toThrow(
      InvalidQueryParamError,
    );

    expect(parseExportEventRegistrationsQuery({})).toEqual({
      statuses: [RegistrationStatus.CONFIRMED, RegistrationStatus.WAITLISTED],
    });
    expect(parseExportEventRegistrationsQuery({ status: "CONFIRMED" })).toEqual({
      statuses: [RegistrationStatus.CONFIRMED],
    });
    expect(() => parseExportEventRegistrationsQuery({ status: "INVALID" })).toThrow(
      InvalidQueryParamError,
    );
    expect(() => parseExportEventRegistrationsQuery({ page: "1" })).toThrow(InvalidQueryParamError);
  });

  it("loads openapi.yaml cleanly with all registration paths", () => {
    const doc = loadOpenApiDocument() as { paths?: Record<string, unknown> };
    expect(doc.paths).toBeDefined();
    expect(doc.paths?.["/events/{id}/registrations"]).toBeDefined();
    expect(doc.paths?.["/events/{id}/registrations/export"]).toBeDefined();
    expect(doc.paths?.["/events/{id}/registrations/me"]).toBeDefined();
    expect(doc.paths?.["/me/registrations"]).toBeDefined();
  });
});
