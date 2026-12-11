import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "../generated/prisma/client.js";
import { EventCategory, EventStatus, RegistrationStatus, UserRole } from "../generated/prisma/enums.js";
import { createPrismaClient } from "../src/lib/prisma.js";
import { DAY_MS, HOUR_MS, deleteUsersAndTheirData, eventRow, namespacedId, userRow } from "./support/fixtures.js";
import { DATABASE_URL, expectFieldErrors, expectProblem, signToken, startTestApi } from "./support/http.js";
import type { TestApi } from "./support/http.js";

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

interface EventListBody {
  data: EventResource[];
  meta: { page: number; pageSize: number; totalItems: number; totalPages: number };
}

const userId = (index: number) => namespacedId("8961", index);
const eventId = (index: number) => namespacedId("8962", index);

/**
 * The catalogue events live in January 2091: no seed row nor other test file uses that window, so listing it with
 * `from` / `to` returns only this file's events.
 */
const WINDOW = "from=2091-01-01T00:00:00Z&to=2091-01-31T23:59:59Z";

describe("Public catalogue: GET /events and GET /events/{id} (E1, E2, PostgreSQL integration)", () => {
  let prisma: PrismaClient;
  let api: TestApi;

  const organizerId = userId(1);
  const [alice, bob, carol] = [userId(2), userId(3), userId(4)];
  const allUserIds = [organizerId, alice, bob, carol];

  const alpha = eventId(1);
  const bravo = eventId(2);
  const charlie = eventId(3);
  const delta = eventId(4);
  const draft = eventId(5);
  const cancelled = eventId(6);
  const past = eventId(7);

  /** Ids of a list answer, in order. */
  async function listIds(query: string): Promise<string[]> {
    const response = await api.request(`/api/events?${query}`);
    expect(response.status).toBe(200);
    return response.json<EventListBody>().data.map((event) => event.id);
  }

  beforeAll(async () => {
    prisma = createPrismaClient(DATABASE_URL);
    await deleteUsersAndTheirData(prisma, allUserIds);

    await prisma.user.createMany({
      data: [
        userRow(organizerId, "organizer.catalogue@example.com", UserRole.ORGANIZER, "Catalogue Org"),
        userRow(alice, "alice.catalogue@example.com"),
        userRow(bob, "bob.catalogue@example.com"),
        userRow(carol, "carol.catalogue@example.com"),
      ],
    });

    const at = (iso: string) => new Date(iso);
    await prisma.event.createMany({
      data: [
        eventRow({
          id: alpha,
          organizerId,
          title: "Alpha workshop",
          description: "Hands-on TypeScript in the Quetzal room",
          category: EventCategory.WORKSHOP,
          location: "Lyon",
          startsAt: at("2091-01-10T18:00:00Z"),
          endsAt: at("2091-01-10T21:00:00Z"),
          capacity: 10,
        }),
        eventRow({
          id: bravo,
          organizerId,
          title: "Bravo concert",
          description: "100% jazz",
          category: EventCategory.CONCERT,
          location: "Paris",
          startsAt: at("2091-01-12T20:00:00Z"),
        }),
        eventRow({
          id: charlie,
          organizerId,
          title: "Charlie conference",
          description: "100 seats",
          category: EventCategory.CONFERENCE,
          location: "Lyon",
          startsAt: at("2091-01-15T09:00:00Z"),
        }),
        // Same start as charlie: the id breaks the tie, so pagination stays stable.
        eventRow({
          id: delta,
          organizerId,
          title: "Delta meetup",
          category: EventCategory.OTHER,
          location: "Grenoble",
          startsAt: at("2091-01-15T09:00:00Z"),
        }),
        eventRow({ id: draft, organizerId, title: "Echo draft", status: EventStatus.DRAFT, startsAt: at("2091-01-11T09:00:00Z") }),
        eventRow({
          id: cancelled,
          organizerId,
          title: "Foxtrot cancelled",
          status: EventStatus.CANCELLED,
          category: EventCategory.CONCERT,
          startsAt: at("2091-01-13T09:00:00Z"),
        }),
        eventRow({
          id: past,
          organizerId,
          title: "Golf past",
          description: "Already held in the Quetzal room",
          startsAt: new Date(Date.now() - 2 * DAY_MS),
          endsAt: new Date(Date.now() - 2 * DAY_MS + 2 * HOUR_MS),
        }),
      ],
    });

    // Only CONFIRMED registrations take a seat.
    await prisma.registration.createMany({
      data: [
        { id: namespacedId("8963", 1), eventId: alpha, userId: alice, status: RegistrationStatus.CONFIRMED },
        { id: namespacedId("8963", 2), eventId: alpha, userId: bob, status: RegistrationStatus.WAITLISTED, position: 1 },
        { id: namespacedId("8963", 3), eventId: alpha, userId: carol, status: RegistrationStatus.CANCELLED },
      ],
    });

    api = await startTestApi(prisma);
  });

  afterAll(async () => {
    await api.close();
    await deleteUsersAndTheirData(prisma, allUserIds);
    await prisma.$disconnect();
  });

  describe("GET /api/events", () => {
    it("lists only PUBLISHED events, by start date then id, with pagination metadata", async () => {
      const response = await api.request(`/api/events?${WINDOW}`);

      expect(response.status).toBe(200);
      const body = response.json<EventListBody>();
      expect(body.data.map((event) => event.id)).toEqual([alpha, bravo, charlie, delta]);
      expect(body.meta).toEqual({ page: 1, pageSize: 20, totalItems: 4, totalPages: 1 });
    });

    it("serializes the Event resource: seats count CONFIRMED registrations only, the waitlist WAITLISTED ones", async () => {
      const body = (await api.request(`/api/events?${WINDOW}&q=alpha`)).json<EventListBody>();
      const [event] = body.data;

      expect(body.data).toHaveLength(1);
      expect(event).toEqual({
        id: alpha,
        title: "Alpha workshop",
        description: "Hands-on TypeScript in the Quetzal room",
        category: EventCategory.WORKSHOP,
        location: "Lyon",
        startsAt: "2091-01-10T18:00:00.000Z",
        endsAt: "2091-01-10T21:00:00.000Z",
        capacity: 10,
        confirmedCount: 1,
        remainingSeats: 9,
        waitlistCount: 1,
        status: EventStatus.PUBLISHED,
        organizer: { id: organizerId, displayName: "Catalogue Org" },
        createdAt: event?.createdAt,
        updatedAt: event?.updatedAt,
      });
    });

    it("starts from now by default: past events are only listed with an explicit from", async () => {
      expect(await listIds("q=quetzal")).toEqual([alpha]);

      const from = new Date(Date.now() - 3 * DAY_MS).toISOString();
      expect(await listIds(`q=quetzal&from=${from}`)).toEqual([past, alpha]);
    });

    it.each([
      { filter: "category=CONCERT", expected: ["bravo"] },
      { filter: "category=CONCERT,WORKSHOP", expected: ["alpha", "bravo"] },
      { filter: "q=ALPHA", expected: ["alpha"] },
      { filter: "q=hands-on", expected: ["alpha"] },
      { filter: "q=paris", expected: ["bravo"] },
      { filter: "q=lyon&category=CONFERENCE", expected: ["charlie"] },
      { filter: "q=%20%20lyon%20%20", expected: ["alpha", "charlie"] },
    ])("filters with $filter", async ({ filter, expected }) => {
      const byName: Record<string, string> = { alpha, bravo, charlie, delta };
      expect(await listIds(`${WINDOW}&${filter}`)).toEqual(expected.map((name) => byName[name]));
    });

    it("includes both bounds of the from/to range", async () => {
      expect(await listIds("from=2091-01-12T20:00:00Z&to=2091-01-15T09:00:00Z")).toEqual([bravo, charlie, delta]);
    });

    it("matches % and _ literally in q instead of as SQL wildcards", async () => {
      expect(await listIds(`${WINDOW}&q=${encodeURIComponent("100%")}`)).toEqual([bravo]);
      expect(await listIds(`${WINDOW}&q=10_`)).toEqual([]);
    });

    it.each([
      { sort: "-startsAt", expected: [charlie, delta, bravo, alpha] },
      { sort: "title", expected: [alpha, bravo, charlie, delta] },
      { sort: "-title", expected: [delta, charlie, bravo, alpha] },
    ])("sorts with sort=$sort, id breaking ties", async ({ sort, expected }) => {
      expect(await listIds(`${WINDOW}&sort=${sort}`)).toEqual(expected);
    });

    it("paginates without gaps nor duplicates", async () => {
      const pages = await Promise.all(
        [1, 2, 3].map(async (page) => (await api.request(`/api/events?${WINDOW}&pageSize=3&page=${page}`)).json<EventListBody>()),
      );

      expect(pages.map((page) => page.data.map((event) => event.id))).toEqual([[alpha, bravo, charlie], [delta], []]);
      expect(pages.map((page) => page.meta)).toEqual([
        { page: 1, pageSize: 3, totalItems: 4, totalPages: 2 },
        { page: 2, pageSize: 3, totalItems: 4, totalPages: 2 },
        { page: 3, pageSize: 3, totalItems: 4, totalPages: 2 },
      ]);
    });

    it.each([
      { query: "status=DRAFT", field: "status", code: "UNKNOWN_PARAMETER" },
      { query: "page=0", field: "page", code: "MIN_VALUE" },
      { query: "page=two", field: "page", code: "INVALID_FORMAT" },
      { query: "page=1&page=2", field: "page", code: "INVALID_TYPE" },
      { query: "pageSize=101", field: "pageSize", code: "MAX_VALUE" },
      { query: "category=FESTIVAL", field: "category", code: "INVALID_VALUE" },
      { query: "from=2091-01-01", field: "from", code: "INVALID_FORMAT" },
      { query: "from=2091-02-01T00:00:00Z&to=2091-01-01T00:00:00Z", field: "to", code: "INVALID_RANGE" },
      { query: "q=a", field: "q", code: "MIN_LENGTH" },
      { query: "sort=popularity", field: "sort", code: "INVALID_VALUE" },
    ])("answers 400 INVALID_QUERY_PARAM for $query", async ({ query, field, code }) => {
      const response = await api.request(`/api/events?${query}`);

      expectFieldErrors(response, [{ field, code }], { status: 400, code: "INVALID_QUERY_PARAM" });
      expect(response.json<{ instance: string }>().instance).toBe("/api/events");
    });
  });

  describe("GET /api/events/{id}", () => {
    it("serves a PUBLISHED event to anyone, as listed in the catalogue", async () => {
      const listed = (await api.request(`/api/events?${WINDOW}&q=alpha`)).json<EventListBody>().data[0];

      const response = await api.request(`/api/events/${alpha}`);

      expect(response.status).toBe(200);
      expect(response.json<{ data: EventResource }>().data).toEqual(listed);
    });

    it("serves a CANCELLED event to anyone, although the catalogue hides it", async () => {
      const response = await api.request(`/api/events/${cancelled}`);

      expect(response.status).toBe(200);
      expect(response.json<{ data: EventResource }>().data.status).toBe(EventStatus.CANCELLED);
    });

    it("ignores an invalid token instead of answering 401: the route is public", async () => {
      const response = await api.request(`/api/events/${alpha}`, { token: "not-a-jwt" });

      expect(response.status).toBe(200);
    });

    it("hides a DRAFT from its own organizer once the token has expired", async () => {
      const valid = await signToken(organizerId, UserRole.ORGANIZER);
      const expired = await signToken(organizerId, UserRole.ORGANIZER, {
        expiresAt: Math.floor(Date.now() / 1000) - 60,
      });

      expect((await api.request(`/api/events/${draft}`, { token: valid })).status).toBe(200);
      expectProblem(await api.request(`/api/events/${draft}`, { token: expired }), 404, "NOT_FOUND");
    });

    it("answers 404 for an unknown id", async () => {
      expectProblem(await api.request(`/api/events/${eventId(999)}`), 404, "NOT_FOUND");
    });
  });
});
