import { createServer } from "node:http";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { SignJWT } from "jose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EventCategory, EventStatus, RegistrationStatus, UserRole } from "../generated/prisma/enums.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import { createApp } from "../src/app.js";
import { createPrismaClient } from "../src/lib/prisma.js";

const DATABASE_URL =
  process.env["DATABASE_URL"] ?? "postgresql://eventhub:eventhub@localhost:5432/eventhub";
const TEST_JWT_SECRET = "integration-test-secret-with-at-least-32-chars";
const JWT_KEY = new TextEncoder().encode(TEST_JWT_SECRET);

/** Dedicated UUID namespace (`8999`) so integration tests never collide with `db:seed` rows. */
function testId(kind: 1 | 2 | 3, index: number): string {
  return `00000000-0000-4000-899${kind}-${String(index).padStart(12, "0")}`;
}

async function signToken(userId: string, role: UserRole = UserRole.PARTICIPANT): Promise<string> {
  return new SignJWT({ role })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(userId)
    .setIssuedAt()
    .setExpirationTime("1h")
    .sign(JWT_KEY);
}

interface ApiJsonResult<T> {
  status: number;
  headers: Headers;
  body: T;
}

interface ProblemBody {
  code: string;
  status: number;
  requestId: string;
  errors?: { field: string; code: string; message: string }[];
}

interface RegistrationBody {
  data: {
    id: string;
    eventId: string;
    userId: string;
    status: RegistrationStatus;
    position: number | null;
    createdAt: string;
  };
}

interface EventDetailBody {
  data: {
    id: string;
    capacity: number;
    confirmedCount: number;
    remainingSeats: number;
  };
}

interface MyRegistrationsBody {
  data: {
    id: string;
    eventId: string;
    status: RegistrationStatus;
    position: number | null;
    promotedAt: string | null;
    createdAt: string;
    event: {
      id: string;
      title: string;
      status: EventStatus;
      startsAt: string;
      endsAt: string;
    };
  }[];
  meta: {
    page: number;
    pageSize: number;
    totalItems: number;
    totalPages: number;
  };
}

describe("Registrations API & Concurrency Guarantee (PostgreSQL integration)", () => {
  let prisma: PrismaClient;
  let server: Server;
  let baseUrl = "";

  const organizerId = testId(1, 1);
  const otherOrganizerId = testId(1, 2);
  const aliceId = testId(1, 3);
  const bobId = testId(1, 4);
  const CONCURRENT_COUNT = 60;
  const concurrentUserIds = Array.from({ length: CONCURRENT_COUNT }, (_, idx) => testId(1, 100 + idx));

  const openEventId = testId(2, 1);
  const draftEventId = testId(2, 2);
  const cancelledEventId = testId(2, 3);
  const pastEventId = testId(2, 4);
  const lastSeatEventId = testId(2, 5);
  const sameUserBurstEventId = testId(2, 6);

  const allTestUserIds = [organizerId, otherOrganizerId, aliceId, bobId, ...concurrentUserIds];
  const allTestEventIds = [
    openEventId,
    draftEventId,
    cancelledEventId,
    pastEventId,
    lastSeatEventId,
    sameUserBurstEventId,
  ];

  async function cleanupTestData(): Promise<void> {
    await prisma.registration.deleteMany({
      where: { OR: [{ eventId: { in: allTestEventIds } }, { userId: { in: allTestUserIds } }] },
    });
    await prisma.event.deleteMany({ where: { id: { in: allTestEventIds } } });
    await prisma.user.deleteMany({ where: { id: { in: allTestUserIds } } });
  }

  async function requestJson<T>(
    path: string,
    init: { method?: string; token?: string; body?: unknown } = {},
  ): Promise<ApiJsonResult<T>> {
    const headers: Record<string, string> = {};
    if (init.token !== undefined) {
      headers["Authorization"] = `Bearer ${init.token}`;
    }
    if (init.body !== undefined) {
      headers["Content-Type"] = "application/json";
    }
    const response = await fetch(`${baseUrl}${path}`, {
      method: init.method ?? "GET",
      headers,
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    });
    const text = await response.text();
    const parsed = (text.length > 0 ? JSON.parse(text) : undefined) as T;
    return { status: response.status, headers: response.headers, body: parsed };
  }

  beforeAll(async () => {
    prisma = createPrismaClient(DATABASE_URL);
    await cleanupTestData();

    const now = Date.now();
    const hourMs = 3_600_000;
    const dayMs = 24 * hourMs;

    await prisma.user.createMany({
      data: [
        {
          id: organizerId,
          email: "organizer.regtest@example.com",
          passwordHash: "!test",
          displayName: "Organizer Test",
          role: UserRole.ORGANIZER,
        },
        {
          id: otherOrganizerId,
          email: "other-org.regtest@example.com",
          passwordHash: "!test",
          displayName: "Other Organizer",
          role: UserRole.ORGANIZER,
        },
        {
          id: aliceId,
          email: "alice.regtest@example.com",
          passwordHash: "!test",
          displayName: "Alice",
          role: UserRole.PARTICIPANT,
        },
        {
          id: bobId,
          email: "bob.regtest@example.com",
          passwordHash: "!test",
          displayName: "Bob",
          role: UserRole.PARTICIPANT,
        },
        ...concurrentUserIds.map((id, idx) => ({
          id,
          email: `concurrent-${idx}.regtest@example.com`,
          passwordHash: "!test",
          displayName: `Participant ${idx}`,
          role: UserRole.PARTICIPANT,
        })),
      ],
    });

    await prisma.event.createMany({
      data: [
        {
          id: openEventId,
          title: "Open Workshop",
          description: "Seats available",
          category: EventCategory.WORKSHOP,
          location: "Lyon",
          startsAt: new Date(now + 7 * dayMs),
          endsAt: new Date(now + 7 * dayMs + 3 * hourMs),
          capacity: 2,
          status: EventStatus.PUBLISHED,
          organizerId,
        },
        {
          id: draftEventId,
          title: "Secret Draft",
          description: "",
          category: EventCategory.CONFERENCE,
          location: "Lyon",
          startsAt: new Date(now + 10 * dayMs),
          endsAt: new Date(now + 10 * dayMs + 2 * hourMs),
          capacity: 10,
          status: EventStatus.DRAFT,
          organizerId: otherOrganizerId,
        },
        {
          id: cancelledEventId,
          title: "Cancelled Concert",
          description: "",
          category: EventCategory.CONCERT,
          location: "Lyon",
          startsAt: new Date(now + 5 * dayMs),
          endsAt: new Date(now + 5 * dayMs + 2 * hourMs),
          capacity: 10,
          status: EventStatus.CANCELLED,
          organizerId,
        },
        {
          id: pastEventId,
          title: "Past Meetup",
          description: "",
          category: EventCategory.OTHER,
          location: "Lyon",
          startsAt: new Date(now - 3 * dayMs),
          endsAt: new Date(now - 3 * dayMs + 2 * hourMs),
          capacity: 20,
          status: EventStatus.PUBLISHED,
          organizerId,
        },
        {
          id: lastSeatEventId,
          title: "High Demand Keynote",
          description: "4 pre-filled seats out of 5 -> 1 remaining seat",
          category: EventCategory.CONFERENCE,
          location: "Lyon",
          startsAt: new Date(now + 14 * dayMs),
          endsAt: new Date(now + 14 * dayMs + 4 * hourMs),
          capacity: 5,
          status: EventStatus.PUBLISHED,
          organizerId,
        },
        {
          id: sameUserBurstEventId,
          title: "Double Click Stress Event",
          description: "",
          category: EventCategory.WORKSHOP,
          location: "Lyon",
          startsAt: new Date(now + 21 * dayMs),
          endsAt: new Date(now + 21 * dayMs + 2 * hourMs),
          capacity: 10,
          status: EventStatus.PUBLISHED,
          organizerId,
        },
      ],
    });

    const app = createApp({ prisma, jwtSecret: TEST_JWT_SECRET });
    server = createServer(app);
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const address = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${address.port}/api`;
  });

  afterAll(async () => {
    if (server !== undefined) {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    }
    if (prisma !== undefined) {
      await cleanupTestData();
      await prisma.$disconnect();
    }
  });

  it("requires authentication (401) and hides non-existent or foreign DRAFT events as 404", async () => {
    const unauth = await requestJson<ProblemBody>(`/events/${openEventId}/registrations`, {
      method: "POST",
    });
    expect(unauth.status).toBe(401);
    expect(unauth.body.code).toBe("UNAUTHENTICATED");
    expect(unauth.headers.get("www-authenticate")).toBe("Bearer");

    const aliceToken = await signToken(aliceId);

    const missing = await requestJson<ProblemBody>(
      "/events/00000000-0000-4000-8999-999999999999/registrations",
      { method: "POST", token: aliceToken },
    );
    expect(missing.status).toBe(404);
    expect(missing.body.code).toBe("NOT_FOUND");

    const foreignDraft = await requestJson<ProblemBody>(`/events/${draftEventId}/registrations`, {
      method: "POST",
      token: aliceToken,
    });
    expect(foreignDraft.status).toBe(404);
    expect(foreignDraft.body.code).toBe("NOT_FOUND");
  });

  it("rejects organizer on own event (403 FORBIDDEN) and closed/past events (422 REGISTRATION_CLOSED)", async () => {
    const orgToken = await signToken(organizerId, UserRole.ORGANIZER);
    const ownEvent = await requestJson<ProblemBody>(`/events/${openEventId}/registrations`, {
      method: "POST",
      token: orgToken,
    });
    expect(ownEvent.status).toBe(403);
    expect(ownEvent.body.code).toBe("FORBIDDEN");

    const aliceToken = await signToken(aliceId);

    const cancelled = await requestJson<ProblemBody>(`/events/${cancelledEventId}/registrations`, {
      method: "POST",
      token: aliceToken,
    });
    expect(cancelled.status).toBe(422);
    expect(cancelled.body.code).toBe("REGISTRATION_CLOSED");

    const past = await requestJson<ProblemBody>(`/events/${pastEventId}/registrations`, {
      method: "POST",
      token: aliceToken,
    });
    expect(past.status).toBe(422);
    expect(past.body.code).toBe("REGISTRATION_CLOSED");
  });

  it("registers (201), enqueues overflow in waitlist (US20), rejects duplicate (409) and cancels idempotently (204)", async () => {
    const aliceToken = await signToken(aliceId);
    const bobToken = await signToken(bobId);
    const thirdToken = await signToken(concurrentUserIds[0]!);

    const created = await requestJson<RegistrationBody>(`/events/${openEventId}/registrations`, {
      method: "POST",
      token: aliceToken,
      body: { participantName: "Alice", email: "alice.regtest@example.com" },
    });
    expect(created.status).toBe(201);
    expect(created.body.data.status).toBe(RegistrationStatus.CONFIRMED);
    expect(created.body.data.userId).toBe(aliceId);

    const duplicate = await requestJson<ProblemBody>(`/events/${openEventId}/registrations`, {
      method: "POST",
      token: aliceToken,
    });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.code).toBe("ALREADY_REGISTERED");

    const second = await requestJson<RegistrationBody>(`/events/${openEventId}/registrations`, {
      method: "POST",
      token: bobToken,
    });
    expect(second.status).toBe(201);

    // Capacity is 2 -> 3rd user is enqueued on the waiting list at position 1 (US20)
    const waitlisted = await requestJson<RegistrationBody>(`/events/${openEventId}/registrations`, {
      method: "POST",
      token: thirdToken,
    });
    expect(waitlisted.status).toBe(201);
    expect(waitlisted.body.data.status).toBe(RegistrationStatus.WAITLISTED);
    expect(waitlisted.body.data.position).toBe(1);

    // Already waitlisted user still gets 409 ALREADY_REGISTERED
    const duplicateWaitlist = await requestJson<ProblemBody>(`/events/${openEventId}/registrations`, {
      method: "POST",
      token: thirdToken,
    });
    expect(duplicateWaitlist.status).toBe(409);
    expect(duplicateWaitlist.body.code).toBe("ALREADY_REGISTERED");

    const detailFull = await requestJson<EventDetailBody>(`/events/${openEventId}`);
    expect(detailFull.body.data.confirmedCount).toBe(2);
    expect(detailFull.body.data.remainingSeats).toBe(0);

    // Clear 3rd user from waitlist before testing plain seat release + re-registration
    const cancelWaitlisted = await requestJson<undefined>(`/events/${openEventId}/registrations/me`, {
      method: "DELETE",
      token: thirdToken,
    });
    expect(cancelWaitlisted.status).toBe(204);

    // Bob cancels -> 204, seat is freed, repeating DELETE is still 204 and confirmedCount stays >= 0
    const cancelFirst = await requestJson<undefined>(`/events/${openEventId}/registrations/me`, {
      method: "DELETE",
      token: bobToken,
    });
    expect(cancelFirst.status).toBe(204);

    const cancelRepeat = await requestJson<undefined>(`/events/${openEventId}/registrations/me`, {
      method: "DELETE",
      token: bobToken,
    });
    expect(cancelRepeat.status).toBe(204);

    const detailAfterCancel = await requestJson<EventDetailBody>(`/events/${openEventId}`);
    expect(detailAfterCancel.body.data.confirmedCount).toBe(1);
    expect(detailAfterCancel.body.data.remainingSeats).toBe(1);

    // Bob can re-register cleanly after cancelling (reactivates row without P2002 duplicate)
    const reRegister = await requestJson<RegistrationBody>(`/events/${openEventId}/registrations`, {
      method: "POST",
      token: bobToken,
    });
    expect(reRegister.status).toBe(201);
    expect(reRegister.body.data.status).toBe(RegistrationStatus.CONFIRMED);
  });

  it("guarantees the last seat under 60 parallel requests (1x CONFIRMED, 59x WAITLISTED with contiguous FIFO positions 1..59)", async () => {
    const prefillUsers = [aliceId, bobId];
    await prisma.event.update({
      where: { id: lastSeatEventId },
      data: { capacity: 3 },
    });
    await prisma.registration.createMany({
      data: prefillUsers.map((userId, index) => ({
        id: testId(3, 500 + index),
        eventId: lastSeatEventId,
        userId,
        status: RegistrationStatus.CONFIRMED,
        position: null,
      })),
    });

    // Now capacity = 3, confirmedCount = 2 -> EXACTLY 1 seat left, and 60 distinct users fire in parallel!
    const tokens = await Promise.all(concurrentUserIds.map((userId) => signToken(userId)));

    const responses = await Promise.all(
      tokens.map((token) =>
        requestJson<RegistrationBody | ProblemBody>(`/events/${lastSeatEventId}/registrations`, {
          method: "POST",
          token,
        }),
      ),
    );

    const created = responses.filter((r): r is ApiJsonResult<RegistrationBody> => r.status === 201);
    const confirmed = created.filter((r) => r.body.data.status === RegistrationStatus.CONFIRMED);
    const waitlisted = created.filter((r) => r.body.data.status === RegistrationStatus.WAITLISTED);

    expect(responses).toHaveLength(CONCURRENT_COUNT);
    expect(created).toHaveLength(CONCURRENT_COUNT);
    expect(confirmed).toHaveLength(1);
    expect(confirmed[0]!.body.data.position).toBeNull();
    expect(waitlisted).toHaveLength(CONCURRENT_COUNT - 1);

    const sortedPositions = waitlisted
      .map((r) => r.body.data.position)
      .sort((a, b) => (a ?? 0) - (b ?? 0));
    const expectedPositions = Array.from({ length: CONCURRENT_COUNT - 1 }, (_, i) => i + 1);
    expect(sortedPositions).toEqual(expectedPositions);

    const dbConfirmedCount = await prisma.registration.count({
      where: { eventId: lastSeatEventId, status: RegistrationStatus.CONFIRMED },
    });
    const dbWaitlistedCount = await prisma.registration.count({
      where: { eventId: lastSeatEventId, status: RegistrationStatus.WAITLISTED },
    });
    const eventRow = await prisma.event.findUniqueOrThrow({ where: { id: lastSeatEventId } });
    expect(dbConfirmedCount).toBe(3);
    expect(dbConfirmedCount).toBeLessThanOrEqual(eventRow.capacity);
    expect(dbWaitlistedCount).toBe(CONCURRENT_COUNT - 1);
  });

  it("prevents duplicate rows when the same user fires 20 parallel requests", async () => {
    const aliceToken = await signToken(aliceId);
    const BURST = 20;

    const responses = await Promise.all(
      Array.from({ length: BURST }, () =>
        requestJson<RegistrationBody | ProblemBody>(
          `/events/${sameUserBurstEventId}/registrations`,
          { method: "POST", token: aliceToken },
        ),
      ),
    );

    const successes = responses.filter((r) => r.status === 201);
    const duplicates = responses.filter(
      (r) => r.status === 409 && "code" in r.body && r.body.code === "ALREADY_REGISTERED",
    );

    expect(successes).toHaveLength(1);
    expect(duplicates).toHaveLength(BURST - 1);

    const rowsInDb = await prisma.registration.count({
      where: { eventId: sameUserBurstEventId, userId: aliceId },
    });
    expect(rowsInDb).toBe(1);
  });

  it("auto-promotes the first waitlisted user in FIFO order on cancellation and exposes promotedAt (US21)", async () => {
    // At this point `openEventId` (capacity 2) has Alice and Bob CONFIRMED.
    const bobToken = await signToken(bobId);
    const wait1UserId = concurrentUserIds[1]!;
    const wait2UserId = concurrentUserIds[2]!;
    const wait3UserId = concurrentUserIds[3]!;
    const wait1Token = await signToken(wait1UserId);
    const wait2Token = await signToken(wait2UserId);
    const wait3Token = await signToken(wait3UserId);

    const w1 = await requestJson<RegistrationBody>(`/events/${openEventId}/registrations`, {
      method: "POST",
      token: wait1Token,
    });
    const w2 = await requestJson<RegistrationBody>(`/events/${openEventId}/registrations`, {
      method: "POST",
      token: wait2Token,
    });
    const w3 = await requestJson<RegistrationBody>(`/events/${openEventId}/registrations`, {
      method: "POST",
      token: wait3Token,
    });
    expect(w1.body.data).toMatchObject({ status: RegistrationStatus.WAITLISTED, position: 1 });
    expect(w2.body.data).toMatchObject({ status: RegistrationStatus.WAITLISTED, position: 2 });
    expect(w3.body.data).toMatchObject({ status: RegistrationStatus.WAITLISTED, position: 3 });

    // Waitlisted #2 cancels -> #3 shifts from 3 to 2, #1 stays at 1
    const cancelW2 = await requestJson<undefined>(`/events/${openEventId}/registrations/me`, {
      method: "DELETE",
      token: wait2Token,
    });
    expect(cancelW2.status).toBe(204);

    const w3RowAfterW2Cancel = await prisma.registration.findUniqueOrThrow({
      where: { eventId_userId: { eventId: openEventId, userId: wait3UserId } },
    });
    expect(w3RowAfterW2Cancel.position).toBe(2);

    // Bob (CONFIRMED) cancels -> wait1 (#1) is automatically promoted to CONFIRMED with promotedAt set,
    // wait3 shifts from 2 to 1, and confirmedCount remains 2.
    const cancelBob = await requestJson<undefined>(`/events/${openEventId}/registrations/me`, {
      method: "DELETE",
      token: bobToken,
    });
    expect(cancelBob.status).toBe(204);

    const wait1Mine = await requestJson<MyRegistrationsBody>("/me/registrations", {
      token: wait1Token,
    });
    expect(wait1Mine.status).toBe(200);
    const promotedItem = wait1Mine.body.data.find((item) => item.eventId === openEventId);
    expect(promotedItem).toBeDefined();
    expect(promotedItem?.status).toBe(RegistrationStatus.CONFIRMED);
    expect(promotedItem?.position).toBeNull();
    expect(promotedItem?.promotedAt).not.toBeNull();

    const w3RowAfterPromotion = await prisma.registration.findUniqueOrThrow({
      where: { eventId_userId: { eventId: openEventId, userId: wait3UserId } },
    });
    expect(w3RowAfterPromotion.status).toBe(RegistrationStatus.WAITLISTED);
    expect(w3RowAfterPromotion.position).toBe(1);

    const detail = await requestJson<EventDetailBody>(`/events/${openEventId}`);
    expect(detail.body.data.confirmedCount).toBe(2);
    expect(detail.body.data.remainingSeats).toBe(0);
  });

  it("returns upcoming and past registrations for the connected user only, with pagination and filters", async () => {
    // Seed a historical registration on `pastEventId` directly in DB for Alice
    await prisma.registration.create({
      data: {
        id: testId(3, 900),
        eventId: pastEventId,
        userId: aliceId,
        status: RegistrationStatus.CONFIRMED,
        position: null,
      },
    });

    const aliceToken = await signToken(aliceId);

    const allRes = await requestJson<MyRegistrationsBody>("/me/registrations?page=1&pageSize=10", {
      token: aliceToken,
    });
    expect(allRes.status).toBe(200);
    expect(allRes.body.meta.page).toBe(1);
    expect(allRes.body.meta.totalItems).toBeGreaterThanOrEqual(3);

    const returnedEventIds = allRes.body.data.map((item) => item.eventId);
    expect(returnedEventIds).toContain(pastEventId);
    expect(returnedEventIds).toContain(openEventId);

    // Filter upcoming only -> excludes `pastEventId`
    const upcomingRes = await requestJson<MyRegistrationsBody>(
      "/me/registrations?timeframe=upcoming",
      { token: aliceToken },
    );
    expect(upcomingRes.status).toBe(200);
    expect(upcomingRes.body.data.map((i) => i.eventId)).not.toContain(pastEventId);

    // Filter past only -> includes `pastEventId`
    const pastRes = await requestJson<MyRegistrationsBody>("/me/registrations?timeframe=past", {
      token: aliceToken,
    });
    expect(pastRes.status).toBe(200);
    expect(pastRes.body.data.map((i) => i.eventId)).toContain(pastEventId);

    // Unknown query param -> 400 INVALID_QUERY_PARAM
    const badQuery = await requestJson<ProblemBody>("/me/registrations?unknown=1", {
      token: aliceToken,
    });
    expect(badQuery.status).toBe(400);
    expect(badQuery.body.code).toBe("INVALID_QUERY_PARAM");

    // Unauthenticated -> 401
    const unauth = await requestJson<ProblemBody>("/me/registrations");
    expect(unauth.status).toBe(401);
    expect(unauth.body.code).toBe("UNAUTHENTICATED");
  });

  it("Seed: allows seeded ORGANIZER and PARTICIPANT accounts to log in when db:seed has run", async () => {
    const graceExists = await prisma.user.findUnique({ where: { email: "grace@example.com" } });
    if (graceExists === null || graceExists.passwordHash.startsWith("!")) {
      return;
    }

    const loginRes = await requestJson<{
      data: { accessToken: string; user: { id: string; role: UserRole } };
    }>("/auth/login", {
      method: "POST",
      body: { email: "grace@example.com", password: "correct horse battery" },
    });

    expect(loginRes.status).toBe(200);
    expect(loginRes.body.data.user.role).toBe(UserRole.ORGANIZER);
    expect(loginRes.body.data.accessToken.length).toBeGreaterThan(20);
  });
});
