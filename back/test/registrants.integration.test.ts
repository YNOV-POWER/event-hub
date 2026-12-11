import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "../generated/prisma/client.js";
import { RegistrationStatus, UserRole } from "../generated/prisma/enums.js";
import { createPrismaClient } from "../src/lib/prisma.js";
import { DAY_MS, deleteUsersAndTheirData, eventRow, namespacedId, userRow } from "./support/fixtures.js";
import { DATABASE_URL, expectFieldErrors, signToken, startTestApi } from "./support/http.js";
import type { TestApi } from "./support/http.js";

interface RegistrantResource {
  id: string;
  userId: string;
  displayName: string;
  email: string;
  status: RegistrationStatus;
  position: number | null;
  createdAt: string;
}

interface RegistrantListBody {
  data: RegistrantResource[];
  meta: { page: number; pageSize: number; totalItems: number; totalPages: number };
}

const userId = (index: number) => namespacedId("8941", index);
const BOM = "﻿";
const CSV_HEADER = "displayName,email,status,position,createdAt";

describe("Organizer registrants: GET /events/{id}/registrations[/export] (PostgreSQL integration)", () => {
  let prisma: PrismaClient;
  let api: TestApi;
  let organizerToken = "";

  const organizerId = userId(1);
  const NAMES = ["alice", "bob", "mallory", "smith", "carol", "dave", "erin"] as const;
  type Name = (typeof NAMES)[number];
  const participants: Record<Name, { id: string; displayName: string }> = {
    alice: { id: userId(2), displayName: "Alice" },
    bob: { id: userId(3), displayName: "Bob" },
    // Spreadsheet formula and separator: the export must neutralize the first and quote the second.
    mallory: { id: userId(4), displayName: '=HYPERLINK("http://evil.example","x")' },
    smith: { id: userId(5), displayName: "Smith, John" },
    carol: { id: userId(6), displayName: "Carol" },
    dave: { id: userId(7), displayName: "Dave" },
    erin: { id: userId(8), displayName: "Erin" },
  };
  const emailOf = (name: Name) => `${name}.registrants@example.com`;
  const allUserIds = [organizerId, ...NAMES.map((name) => participants[name].id)];

  const eventId = namespacedId("8942", 1);
  const emptyEventId = namespacedId("8942", 2);
  const firstRegistrationAt = Date.UTC(2026, 10, 2, 9, 0, 0);

  /** Registrations of `eventId`, created one minute apart in this order. */
  const registrations: { name: Name; status: RegistrationStatus; position: number | null }[] = [
    { name: "alice", status: RegistrationStatus.CONFIRMED, position: null },
    { name: "bob", status: RegistrationStatus.CONFIRMED, position: null },
    { name: "mallory", status: RegistrationStatus.CONFIRMED, position: null },
    { name: "smith", status: RegistrationStatus.CONFIRMED, position: null },
    // carol registered before dave but is behind him on the waiting list: position wins over date.
    { name: "carol", status: RegistrationStatus.WAITLISTED, position: 2 },
    { name: "dave", status: RegistrationStatus.WAITLISTED, position: 1 },
    { name: "erin", status: RegistrationStatus.CANCELLED, position: null },
  ];
  const registrationId = (name: Name) => namespacedId("8943", registrations.findIndex((r) => r.name === name) + 1);
  const createdAtOf = (name: Name) =>
    new Date(firstRegistrationAt + registrations.findIndex((r) => r.name === name) * 60_000).toISOString();

  const list = (query = "", id = eventId) =>
    api.request(`/api/events/${id}/registrations${query}`, { token: organizerToken });
  const exportCsv = (query = "", id = eventId) =>
    api.request(`/api/events/${id}/registrations/export${query}`, { token: organizerToken });
  const namesOf = (body: RegistrantListBody) =>
    body.data.map((item) => NAMES.find((name) => participants[name].id === item.userId));

  beforeAll(async () => {
    prisma = createPrismaClient(DATABASE_URL);
    await deleteUsersAndTheirData(prisma, allUserIds);

    await prisma.user.createMany({
      data: [
        userRow(organizerId, "organizer.registrants@example.com", UserRole.ORGANIZER),
        ...NAMES.map((name) =>
          userRow(participants[name].id, emailOf(name), UserRole.PARTICIPANT, participants[name].displayName),
        ),
      ],
    });
    const startsAt = new Date(Date.now() + 30 * DAY_MS);
    await prisma.event.createMany({
      data: [
        eventRow({ id: eventId, organizerId, title: "Soirée Jazz & Blues : édition 2091", startsAt, capacity: 4 }),
        eventRow({ id: emptyEventId, organizerId, title: "Empty event", startsAt }),
      ],
    });
    await prisma.registration.createMany({
      data: registrations.map(({ name, status, position }) => ({
        id: registrationId(name),
        eventId,
        userId: participants[name].id,
        status,
        position,
        createdAt: new Date(createdAtOf(name)),
      })),
    });

    organizerToken = await signToken(organizerId, UserRole.ORGANIZER);
    api = await startTestApi(prisma);
  });

  afterAll(async () => {
    await api.close();
    await deleteUsersAndTheirData(prisma, allUserIds);
    await prisma.$disconnect();
  });

  describe("GET /api/events/{id}/registrations", () => {
    it("lists active registrants with their email: confirmed by date, then waitlisted by position", async () => {
      const response = await list();

      expect(response.status).toBe(200);
      const body = response.json<RegistrantListBody>();
      expect(namesOf(body)).toEqual(["alice", "bob", "mallory", "smith", "dave", "carol"]);
      expect(body.data[0]).toEqual({
        id: registrationId("alice"),
        userId: participants.alice.id,
        displayName: "Alice",
        email: emailOf("alice"),
        status: RegistrationStatus.CONFIRMED,
        position: null,
        createdAt: createdAtOf("alice"),
      });
      expect(body.data.find((item) => item.userId === participants.dave.id)).toMatchObject({
        status: RegistrationStatus.WAITLISTED,
        position: 1,
      });
      expect(body.meta).toEqual({ page: 1, pageSize: 20, totalItems: 6, totalPages: 1 });
    });

    it.each([
      { status: "CANCELLED", expected: ["erin"] },
      { status: "WAITLISTED", expected: ["dave", "carol"] },
      { status: "CONFIRMED,WAITLISTED,CANCELLED", expected: ["alice", "bob", "mallory", "smith", "dave", "carol", "erin"] },
    ])("filters with status=$status", async ({ status, expected }) => {
      expect(namesOf((await list(`?status=${status}`)).json<RegistrantListBody>())).toEqual(expected);
    });

    it("paginates", async () => {
      const body = (await list("?pageSize=4&page=2")).json<RegistrantListBody>();

      expect(namesOf(body)).toEqual(["dave", "carol"]);
      expect(body.meta).toEqual({ page: 2, pageSize: 4, totalItems: 6, totalPages: 2 });
    });

    it("answers an empty page for an event without registrations", async () => {
      const response = await list("", emptyEventId);

      expect(response.status).toBe(200);
      expect(response.json<RegistrantListBody>()).toEqual({
        data: [],
        meta: { page: 1, pageSize: 20, totalItems: 0, totalPages: 0 },
      });
    });

    it.each([
      { query: "status=PENDING", field: "status", code: "INVALID_VALUE" },
      { query: "pageSize=101", field: "pageSize", code: "MAX_VALUE" },
      { query: "sort=email", field: "sort", code: "UNKNOWN_PARAMETER" },
    ])("answers 400 INVALID_QUERY_PARAM for $query", async ({ query, field, code }) => {
      expectFieldErrors(await list(`?${query}`), [{ field, code }], { status: 400, code: "INVALID_QUERY_PARAM" });
    });
  });

  describe("GET /api/events/{id}/registrations/export", () => {
    const row = (name: Name, cells: string) => `${cells},${emailOf(name)},`;

    it("downloads every active registrant as a UTF-8 CSV safe to open in a spreadsheet", async () => {
      const response = await exportCsv();

      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("text/csv; charset=utf-8");
      expect(response.headers.get("content-disposition")).toBe(
        'attachment; filename="registrations-soiree-jazz-blues-edition-2091.csv"',
      );
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("x-content-type-options")).toBe("nosniff");
      expect(response.text).toBe(
        `${BOM}${[
          CSV_HEADER,
          `${row("alice", "Alice")}CONFIRMED,,${createdAtOf("alice")}`,
          `${row("bob", "Bob")}CONFIRMED,,${createdAtOf("bob")}`,
          `${row("mallory", `"'=HYPERLINK(""http://evil.example"",""x"")"`)}CONFIRMED,,${createdAtOf("mallory")}`,
          `${row("smith", '"Smith, John"')}CONFIRMED,,${createdAtOf("smith")}`,
          `${row("dave", "Dave")}WAITLISTED,1,${createdAtOf("dave")}`,
          `${row("carol", "Carol")}WAITLISTED,2,${createdAtOf("carol")}`,
        ].join("\r\n")}\r\n`,
      );
    });

    it("applies the status filter, without pagination", async () => {
      const cancelled = await exportCsv("?status=CANCELLED");

      expect(cancelled.text).toBe(`${BOM}${CSV_HEADER}\r\n${row("erin", "Erin")}CANCELLED,,${createdAtOf("erin")}\r\n`);
      expectFieldErrors(await exportCsv("?page=1"), [{ field: "page", code: "UNKNOWN_PARAMETER" }], {
        status: 400,
        code: "INVALID_QUERY_PARAM",
      });
    });

    it("exports only the header line for an event without registrations", async () => {
      const response = await exportCsv("", emptyEventId);

      expect(response.status).toBe(200);
      expect(response.headers.get("content-disposition")).toBe('attachment; filename="registrations-empty-event.csv"');
      expect(response.text).toBe(`${BOM}${CSV_HEADER}\r\n`);
    });
  });
});
