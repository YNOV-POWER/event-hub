import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "../generated/prisma/client.js";
import { EventCategory, EventStatus, RegistrationStatus, UserRole } from "../generated/prisma/enums.js";
import { createPrismaClient } from "../src/lib/prisma.js";
import { DAY_MS, HOUR_MS, deleteUsersAndTheirData, eventRow, namespacedId, userRow } from "./support/fixtures.js";
import { DATABASE_URL, expectFieldErrors, expectProblem, signToken, startTestApi } from "./support/http.js";
import type { ApiResponse, TestApi } from "./support/http.js";

interface EventResource {
  id: string;
  title: string;
  description: string;
  category: EventCategory;
  location: string;
  startsAt: string;
  endsAt: string;
  capacity: number;
  confirmedCount: number;
  remainingSeats: number;
  waitlistCount: number;
  status: EventStatus;
  organizer: { id: string; displayName: string };
  createdAt: string;
  updatedAt: string;
}

interface EventBody {
  data: EventResource;
}

interface EventListBody {
  data: EventResource[];
  meta: { page: number; pageSize: number; totalItems: number; totalPages: number };
}

const userId = (index: number) => namespacedId("8951", index);
const eventId = (index: number) => namespacedId("8952", index);
const RACE_COUNT = 8;

describe("Organizer event management: POST /events, PATCH /events/{id}, GET /me/events (E3-E5, PostgreSQL)", () => {
  let prisma: PrismaClient;
  let api: TestApi;

  const organizerId = userId(1);
  const otherOrganizerId = userId(2);
  const listOrganizerId = userId(3);
  const [alice, bob, carol] = [userId(4), userId(5), userId(6)];
  const deletedOrganizerId = userId(7);
  const allUserIds = [organizerId, otherOrganizerId, listOrganizerId, alice, bob, carol, deletedOrganizerId];

  const editable = eventId(1);
  const cancelled = eventId(2);
  const pastEvent = eventId(3);
  const schedule = eventId(4);
  const raceEvents = Array.from({ length: RACE_COUNT }, (_, index) => eventId(100 + index));
  const [listDraft, listPast, listCancelled, listPublished] = [eventId(11), eventId(12), eventId(13), eventId(14)];

  const now = Date.now();
  const pastStart = new Date(now - 3 * DAY_MS);
  const scheduleStart = new Date(now + 20 * DAY_MS);
  const scheduleEnd = new Date(scheduleStart.getTime() + 2 * HOUR_MS);

  let organizerToken = "";
  let otherOrganizerToken = "";
  let listOrganizerToken = "";
  let aliceToken = "";

  const patch = (id: string, body: unknown, token = organizerToken) =>
    api.request(`/api/events/${id}`, { method: "PATCH", token, body });

  const stored = (id: string) => prisma.event.findUniqueOrThrow({ where: { id } });

  beforeAll(async () => {
    prisma = createPrismaClient(DATABASE_URL);
    await deleteUsersAndTheirData(prisma, allUserIds);

    await prisma.user.createMany({
      data: [
        userRow(organizerId, "organizer.management@example.com", UserRole.ORGANIZER, "Manager Org"),
        userRow(otherOrganizerId, "other.management@example.com", UserRole.ORGANIZER),
        userRow(listOrganizerId, "lister.management@example.com", UserRole.ORGANIZER),
        userRow(alice, "alice.management@example.com"),
        userRow(bob, "bob.management@example.com"),
        userRow(carol, "carol.management@example.com"),
      ],
    });

    const future = (days: number) => new Date(now + days * DAY_MS);
    await prisma.event.createMany({
      data: [
        eventRow({ id: editable, organizerId, title: "Editable event", description: "Keep me", startsAt: future(30), capacity: 5 }),
        eventRow({ id: cancelled, organizerId, status: EventStatus.CANCELLED, startsAt: future(30) }),
        eventRow({ id: pastEvent, organizerId, title: "Past event", startsAt: pastStart }),
        eventRow({ id: schedule, organizerId, startsAt: scheduleStart, endsAt: scheduleEnd }),
        ...raceEvents.map((id) => eventRow({ id, organizerId, startsAt: future(40), capacity: 2 })),
        eventRow({ id: listDraft, organizerId: listOrganizerId, status: EventStatus.DRAFT, startsAt: future(5) }),
        eventRow({ id: listPast, organizerId: listOrganizerId, startsAt: future(-10) }),
        eventRow({ id: listCancelled, organizerId: listOrganizerId, status: EventStatus.CANCELLED, startsAt: future(2) }),
        eventRow({ id: listPublished, organizerId: listOrganizerId, startsAt: future(8) }),
      ],
    });

    await prisma.registration.createMany({
      data: [
        // editable: 2 confirmed seats out of 5, plus a waitlisted registration that takes no seat.
        { eventId: editable, userId: alice, status: RegistrationStatus.CONFIRMED },
        { eventId: editable, userId: bob, status: RegistrationStatus.CONFIRMED },
        { eventId: editable, userId: carol, status: RegistrationStatus.WAITLISTED, position: 1 },
        // race events: 1 confirmed seat out of 2.
        ...raceEvents.map((id) => ({ eventId: id, userId: bob, status: RegistrationStatus.CONFIRMED })),
      ],
    });

    [organizerToken, otherOrganizerToken, listOrganizerToken, aliceToken] = await Promise.all([
      signToken(organizerId, UserRole.ORGANIZER),
      signToken(otherOrganizerId, UserRole.ORGANIZER),
      signToken(listOrganizerId, UserRole.ORGANIZER),
      signToken(alice, UserRole.PARTICIPANT),
    ]);

    // The same organizer sends far more than the default 30 event mutations per minute (US24).
    api = await startTestApi(prisma, { sensitiveRateLimit: { limit: 1_000, windowMs: 60_000 } });
  });

  afterAll(async () => {
    await api.close();
    await deleteUsersAndTheirData(prisma, allUserIds);
    await prisma.$disconnect();
  });

  describe("POST /api/events", () => {
    const startsAt = new Date(now + 10 * DAY_MS).toISOString();
    const endsAt = new Date(now + 10 * DAY_MS + 3 * HOUR_MS).toISOString();
    const validBody = {
      title: "Integration workshop",
      category: EventCategory.WORKSHOP,
      location: "Lyon",
      startsAt,
      endsAt,
      capacity: 30,
    };

    const create = (body: unknown, token = organizerToken) =>
      api.request("/api/events", { method: "POST", token, body });
    const countOrganizerEvents = () => prisma.event.count({ where: { organizerId } });

    it("creates a DRAFT owned by the caller, at the URL given by Location", async () => {
      const response = await create({ ...validBody, title: "  Integration workshop  ", location: "  Lyon  " });

      expect(response.status).toBe(201);
      const { data } = response.json<EventBody>();
      expect(data).toEqual({
        id: data.id,
        title: "Integration workshop",
        description: "",
        category: EventCategory.WORKSHOP,
        location: "Lyon",
        startsAt,
        endsAt,
        capacity: 30,
        confirmedCount: 0,
        remainingSeats: 30,
        waitlistCount: 0,
        status: EventStatus.DRAFT,
        organizer: { id: organizerId, displayName: "Manager Org" },
        createdAt: data.createdAt,
        updatedAt: data.updatedAt,
      });

      const location = `/api/events/${data.id}`;
      expect(response.headers.get("location")).toBe(location);
      const asOwner = await api.request(location, { token: organizerToken });
      expect(asOwner.status).toBe(200);
      expect(asOwner.json<EventBody>().data).toEqual(data);
      expectProblem(await api.request(location), 404, "NOT_FOUND");

      await expect(stored(data.id)).resolves.toMatchObject({ organizerId, status: EventStatus.DRAFT });
    });

    it("lists every faulty field of an empty body", async () => {
      const response = await create({});

      const problem = expectProblem(response, 422, "VALIDATION_FAILED");
      expect(problem.errors?.map((error) => error.field).sort()).toEqual(
        ["capacity", "category", "endsAt", "location", "startsAt", "title"].sort(),
      );
    });

    it.each([
      { case: "title of 2 chars once trimmed", body: { title: "  ab  " }, field: "title", code: "MIN_LENGTH" },
      { case: "title over 120 chars", body: { title: "x".repeat(121) }, field: "title", code: "MAX_LENGTH" },
      { case: "description over 5000 chars", body: { description: "x".repeat(5001) }, field: "description", code: "MAX_LENGTH" },
      { case: "unknown category", body: { category: "FESTIVAL" }, field: "category", code: "INVALID_VALUE" },
      { case: "blank location", body: { location: "   " }, field: "location", code: "MIN_LENGTH" },
      { case: "date with an offset", body: { startsAt: "2091-01-10T18:00:00+01:00" }, field: "startsAt", code: "INVALID_FORMAT" },
      { case: "end equal to start", body: { endsAt: startsAt }, field: "endsAt", code: "INVALID_RANGE" },
      {
        case: "start in the past",
        body: { startsAt: new Date(now - HOUR_MS).toISOString(), endsAt: new Date(now + HOUR_MS).toISOString() },
        field: "startsAt",
        code: "PAST_DATE",
      },
      { case: "capacity of 0 (R1)", body: { capacity: 0 }, field: "capacity", code: "MIN_VALUE" },
      { case: "decimal capacity", body: { capacity: 2.5 }, field: "capacity", code: "INVALID_TYPE" },
      { case: "capacity as a string", body: { capacity: "30" }, field: "capacity", code: "INVALID_TYPE" },
      { case: "capacity over PostgreSQL integer", body: { capacity: 2_147_483_648 }, field: "capacity", code: "MAX_VALUE" },
      { case: "client-chosen status", body: { status: EventStatus.PUBLISHED }, field: "status", code: "UNKNOWN_FIELD" },
    ])("refuses a $case with 422 $code and creates nothing", async ({ body, field, code }) => {
      const before = await countOrganizerEvents();

      expectFieldErrors(await create({ ...validBody, ...body }), [{ field, code }]);
      await expect(countOrganizerEvents()).resolves.toBe(before);
    });

    it("answers 401, not 500, when the organizer behind a valid token no longer exists", async () => {
      await prisma.user.create({
        data: userRow(deletedOrganizerId, "deleted.management@example.com", UserRole.ORGANIZER),
      });
      const token = await signToken(deletedOrganizerId, UserRole.ORGANIZER);
      await prisma.user.delete({ where: { id: deletedOrganizerId } });

      const response = await create(validBody, token);

      expectProblem(response, 401, "UNAUTHENTICATED");
      expect(response.headers.get("www-authenticate")).toBe("Bearer");
    });
  });

  describe("PATCH /api/events/{id}", () => {
    it("updates only the fields sent", async () => {
      const before = await stored(editable);

      const response = await patch(editable, { title: "  Renamed event  ", capacity: 6 });

      expect(response.status).toBe(200);
      const { data } = response.json<EventBody>();
      expect(data).toMatchObject({
        title: "Renamed event",
        capacity: 6,
        description: "Keep me",
        status: EventStatus.PUBLISHED,
        confirmedCount: 2,
        remainingSeats: 4,
        startsAt: before.startsAt.toISOString(),
      });
      expect(new Date(data.updatedAt).getTime()).toBeGreaterThan(before.updatedAt.getTime());
      await expect(stored(editable)).resolves.toMatchObject({ title: "Renamed event", capacity: 6, description: "Keep me" });
    });

    it("returns the event untouched for an empty body", async () => {
      const before = await stored(editable);

      const response = await patch(editable, {});

      expect(response.status).toBe(200);
      expect(response.json<EventBody>().data.updatedAt).toBe(before.updatedAt.toISOString());
    });

    it("refuses a capacity below the confirmed registrations (R6), waitlisted ones not counted", async () => {
      const capacityBefore = (await stored(editable)).capacity;

      expectProblem(await patch(editable, { capacity: 1 }), 409, "CAPACITY_BELOW_CONFIRMED");
      await expect(stored(editable)).resolves.toMatchObject({ capacity: capacityBefore });

      const atConfirmed = await patch(editable, { capacity: 2 });
      expect(atConfirmed.status).toBe(200);
      expect(atConfirmed.json<EventBody>().data).toMatchObject({ capacity: 2, confirmedCount: 2, remainingSeats: 0 });
    });

    it.each([
      { case: "null description", body: { description: null }, field: "description", code: "INVALID_TYPE" },
      { case: "status change", body: { status: EventStatus.CANCELLED }, field: "status", code: "UNKNOWN_FIELD" },
      { case: "organizer change", body: { organizerId: userId(2) }, field: "organizerId", code: "UNKNOWN_FIELD" },
      { case: "capacity of 0", body: { capacity: 0 }, field: "capacity", code: "MIN_VALUE" },
    ])("refuses a $case with 422 $code and changes nothing", async ({ body, field, code }) => {
      const before = await stored(editable);

      expectFieldErrors(await patch(editable, body), [{ field, code }]);
      await expect(stored(editable)).resolves.toEqual(before);
    });

    it("refuses to edit a CANCELLED event (409 EVENT_NOT_EDITABLE)", async () => {
      expectProblem(await patch(cancelled, { title: "Back from the dead" }), 409, "EVENT_NOT_EDITABLE");
    });

    describe("schedule rules", () => {
      it("refuses a new start date in the past", async () => {
        expectFieldErrors(await patch(schedule, { startsAt: new Date(now - HOUR_MS).toISOString() }), [
          { field: "startsAt", code: "PAST_DATE" },
        ]);
      });

      it("keeps the end after the start, reporting the field that was sent", async () => {
        const afterEnd = new Date(scheduleEnd.getTime() + HOUR_MS).toISOString();
        const beforeStart = new Date(scheduleStart.getTime() - HOUR_MS).toISOString();

        expectFieldErrors(await patch(schedule, { startsAt: afterEnd }), [{ field: "startsAt", code: "INVALID_RANGE" }]);
        expectFieldErrors(await patch(schedule, { endsAt: beforeStart }), [{ field: "endsAt", code: "INVALID_RANGE" }]);
        await expect(stored(schedule)).resolves.toMatchObject({ startsAt: scheduleStart, endsAt: scheduleEnd });
      });

      it("moves both dates at once", async () => {
        const startsAt = new Date(scheduleEnd.getTime() + HOUR_MS).toISOString();
        const endsAt = new Date(scheduleEnd.getTime() + 3 * HOUR_MS).toISOString();

        const response = await patch(schedule, { startsAt, endsAt });

        expect(response.status).toBe(200);
        expect(response.json<EventBody>().data).toMatchObject({ startsAt, endsAt });
      });

      it("keeps a past event editable when its stored start date is sent back unchanged", async () => {
        const unchanged = await patch(pastEvent, { title: "Past event, renamed", startsAt: pastStart.toISOString() });
        const moved = await patch(pastEvent, { startsAt: new Date(pastStart.getTime() - HOUR_MS).toISOString() });

        expect(unchanged.status).toBe(200);
        expect(unchanged.json<EventBody>().data.title).toBe("Past event, renamed");
        expectFieldErrors(moved, [{ field: "startsAt", code: "PAST_DATE" }]);
      });
    });

    it("applies the documented order of checks", async () => {
      // Role before body: a participant gets 403 even with an invalid body.
      expectProblem(await patch(editable, { capacity: 0 }, aliceToken), 403, "FORBIDDEN");
      // Body before existence: an invalid body on an unknown event is a 422.
      expectProblem(await patch(eventId(999), { capacity: 0 }), 422, "VALIDATION_FAILED");
      expectProblem(await patch(eventId(999), { title: "Ghost" }), 404, "NOT_FOUND");
      // Ownership before status: another organizer's cancelled event is a 403, not a 409.
      expectProblem(await patch(cancelled, { title: "Mine now" }, otherOrganizerToken), 403, "FORBIDDEN");
      // Status before dates: a cancelled event is a 409 even with a past start date.
      expectProblem(
        await patch(cancelled, { startsAt: new Date(now - HOUR_MS).toISOString() }),
        409,
        "EVENT_NOT_EDITABLE",
      );
      // Dates before capacity.
      expectProblem(
        await patch(editable, { capacity: 1, startsAt: new Date(now - HOUR_MS).toISOString() }),
        422,
        "VALIDATION_FAILED",
      );
    });

    it("serializes a capacity decrease and a concurrent registration: confirmedCount never exceeds capacity", async () => {
      // Each event has 1 confirmed seat out of 2. Alice takes the last seat while the organizer lowers capacity to 1:
      // whichever locks the event first wins. Registration first: she is confirmed and the decrease is refused (R6).
      // Decrease first: the event is full, so she joins the waitlist (US20).
      const outcomes = await Promise.all(
        raceEvents.map(async (id) => {
          const [registration, capacityChange] = await Promise.all([
            api.request(`/api/events/${id}/registrations`, { method: "POST", token: aliceToken }),
            patch(id, { capacity: 1 }),
          ]);
          return { id, registration, capacityChange };
        }),
      );

      const outcomeOf = (response: ApiResponse): string => {
        if (response.status >= 300) {
          return `${response.status} ${response.json<{ code: string }>().code}`;
        }
        if (response.status === 201) {
          return `201 ${response.json<{ data: { status: RegistrationStatus } }>().data.status}`;
        }
        return String(response.status);
      };
      for (const { id, registration, capacityChange } of outcomes) {
        expect([
          ["201 CONFIRMED", "409 CAPACITY_BELOW_CONFIRMED"],
          ["201 WAITLISTED", "200"],
        ]).toContainEqual([outcomeOf(registration), outcomeOf(capacityChange)]);
        const event = await stored(id);
        const confirmed = await prisma.registration.count({ where: { eventId: id, status: RegistrationStatus.CONFIRMED } });
        expect(confirmed).toBeLessThanOrEqual(event.capacity);
      }
    });
  });

  describe("GET /api/me/events", () => {
    const listMine = (query = "") => api.request(`/api/me/events${query}`, { token: listOrganizerToken });

    it("lists all the organizer's events, every status and past ones included", async () => {
      const response = await listMine();

      expect(response.status).toBe(200);
      const body = response.json<EventListBody>();
      expect(body.data.map((event) => event.id)).toEqual([listPast, listCancelled, listDraft, listPublished]);
      expect(body.data.every((event) => event.organizer.id === listOrganizerId)).toBe(true);
      expect(body.meta).toEqual({ page: 1, pageSize: 20, totalItems: 4, totalPages: 1 });
    });

    it("filters by status, sorts and paginates", async () => {
      const byStatus = (await listMine("?status=DRAFT,CANCELLED")).json<EventListBody>();
      const descending = (await listMine("?sort=-startsAt")).json<EventListBody>();
      const secondPage = (await listMine("?status=PUBLISHED&pageSize=1&page=2")).json<EventListBody>();

      expect(byStatus.data.map((event) => event.id)).toEqual([listCancelled, listDraft]);
      expect(descending.data.map((event) => event.id)).toEqual([listPublished, listDraft, listCancelled, listPast]);
      expect(secondPage.data.map((event) => event.id)).toEqual([listPublished]);
      expect(secondPage.meta).toEqual({ page: 2, pageSize: 1, totalItems: 2, totalPages: 2 });
    });

    it.each([
      { query: "from=2091-01-01T00:00:00Z", field: "from", code: "UNKNOWN_PARAMETER" },
      { query: "category=WORKSHOP", field: "category", code: "UNKNOWN_PARAMETER" },
      { query: "status=ARCHIVED", field: "status", code: "INVALID_VALUE" },
      { query: "pageSize=0", field: "pageSize", code: "MIN_VALUE" },
    ])("answers 400 INVALID_QUERY_PARAM for $query", async ({ query, field, code }) => {
      expectFieldErrors(await listMine(`?${query}`), [{ field, code }], { status: 400, code: "INVALID_QUERY_PARAM" });
    });
  });
});
