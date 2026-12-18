import { createServer } from "node:http";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { SignJWT } from "jose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EventCategory, EventStatus, RegistrationStatus, UserRole } from "../generated/prisma/enums.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import { createApp } from "../src/app.js";
import type { EventChangeNotice } from "../src/modules/events/event-change.notifier.js";
import { createPrismaClient } from "../src/lib/prisma.js";

const DATABASE_URL =
  process.env["DATABASE_URL"] ?? "postgresql://eventhub:eventhub@localhost:5432/eventhub";
const TEST_JWT_SECRET = "integration-test-secret-with-at-least-32-chars";
const JWT_KEY = new TextEncoder().encode(TEST_JWT_SECRET);
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

function testId(kind: 1 | 2 | 3, index: number): string {
  return `00000000-0000-4000-898${kind}-${String(index).padStart(12, "0")}`;
}

function signToken(userId: string, role: UserRole): Promise<string> {
  return new SignJWT({ role })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(userId)
    .setIssuedAt()
    .setExpirationTime("1h")
    .sign(JWT_KEY);
}

interface EventBody {
  data: {
    id: string;
    status: EventStatus;
    capacity: number;
    confirmedCount: number;
    remainingSeats: number;
    updatedAt: string;
  };
}

interface ProblemBody {
  code: string;
  status: number;
  errors?: { field: string; code: string; message: string }[];
}

describe("Publication et annulation d'un événement (E6, E7, PostgreSQL)", () => {
  let prisma: PrismaClient;
  let server: Server;
  let baseUrl = "";
  let organizerToken = "";
  let otherOrganizerToken = "";
  let participantToken = "";
  const changeNotices: EventChangeNotice[] = [];

  const organizerId = testId(1, 1);
  const otherOrganizerId = testId(1, 2);
  const aliceId = testId(1, 3);
  const bobId = testId(1, 4);
  const userIds = [organizerId, otherOrganizerId, aliceId, bobId];

  const draftId = testId(2, 1);
  const pastDraftId = testId(2, 2);
  const publishedWithRegistrationsId = testId(2, 3);
  const draftToCancelId = testId(2, 4);
  const otherDraftId = testId(2, 5);
  const otherPublishedId = testId(2, 6);
  const cancelledId = testId(2, 7);
  const eventIds = [
    draftId,
    pastDraftId,
    publishedWithRegistrationsId,
    draftToCancelId,
    otherDraftId,
    otherPublishedId,
    cancelledId,
  ];

  async function cleanup(): Promise<void> {
    await prisma.registration.deleteMany({
      where: {
        OR: [
          { eventId: { in: eventIds } },
          { event: { organizerId: { in: userIds } } },
          { userId: { in: userIds } },
        ],
      },
    });
    await prisma.event.deleteMany({
      where: { OR: [{ id: { in: eventIds } }, { organizerId: { in: userIds } }] },
    });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  }

  async function post<T>(path: string, token?: string): Promise<{ status: number; body: T }> {
    const response = await fetch(`${baseUrl}${path}`, {
      method: "POST",
      headers: token === undefined ? {} : { Authorization: `Bearer ${token}` },
    });
    return { status: response.status, body: (await response.json()) as T };
  }

  beforeAll(async () => {
    prisma = createPrismaClient(DATABASE_URL);
    await cleanup();

    const now = Date.now();
    const future = (days: number) => new Date(now + days * DAY_MS);
    const event = (
      id: string,
      organizer: string,
      status: EventStatus,
      startsAt: Date,
      capacity = 10,
    ) => ({
      id,
      title: `Lifecycle ${id.slice(-2)}`,
      description: "",
      category: EventCategory.WORKSHOP,
      location: "Lyon",
      startsAt,
      endsAt: new Date(startsAt.getTime() + 2 * HOUR_MS),
      capacity,
      status,
      organizerId: organizer,
    });

    await prisma.user.createMany({
      data: [
        { id: organizerId, email: "organizer.lifecycle@example.com", role: UserRole.ORGANIZER },
        { id: otherOrganizerId, email: "other-org.lifecycle@example.com", role: UserRole.ORGANIZER },
        { id: aliceId, email: "alice.lifecycle@example.com", role: UserRole.PARTICIPANT },
        { id: bobId, email: "bob.lifecycle@example.com", role: UserRole.PARTICIPANT },
      ].map((user) => ({ ...user, passwordHash: "!test", displayName: user.email.split(".")[0] ?? "Test" })),
    });

    await prisma.event.createMany({
      data: [
        event(draftId, organizerId, EventStatus.DRAFT, future(10)),
        event(pastDraftId, organizerId, EventStatus.DRAFT, future(-2)),
        event(publishedWithRegistrationsId, organizerId, EventStatus.PUBLISHED, future(5), 1),
        event(draftToCancelId, organizerId, EventStatus.DRAFT, future(12)),
        event(otherDraftId, otherOrganizerId, EventStatus.DRAFT, future(8)),
        event(otherPublishedId, otherOrganizerId, EventStatus.PUBLISHED, future(9)),
        event(cancelledId, organizerId, EventStatus.CANCELLED, future(6)),
      ],
    });

    await prisma.registration.createMany({
      data: [
        { eventId: publishedWithRegistrationsId, userId: aliceId, status: RegistrationStatus.CONFIRMED },
        {
          eventId: publishedWithRegistrationsId,
          userId: bobId,
          status: RegistrationStatus.WAITLISTED,
          position: 1,
        },
      ],
    });

    organizerToken = await signToken(organizerId, UserRole.ORGANIZER);
    otherOrganizerToken = await signToken(otherOrganizerId, UserRole.ORGANIZER);
    participantToken = await signToken(aliceId, UserRole.PARTICIPANT);

    server = createServer(
      createApp({
        prisma,
        jwtSecret: TEST_JWT_SECRET,
        eventChangeNotifier: {
          notifyEventChanged(notice) {
            changeNotices.push(notice);
          },
        },
      }),
    );
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  });

  afterAll(async () => {
    if (server !== undefined) {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    }
    if (prisma !== undefined) {
      await cleanup();
      await prisma.$disconnect();
    }
  });

  it("exige un jeton (401) et le rôle organisateur (403)", async () => {
    const anonymous = await post<ProblemBody>(`/events/${draftId}/publish`);
    const participant = await post<ProblemBody>(`/events/${draftId}/cancel`, participantToken);

    expect([anonymous.status, anonymous.body.code]).toEqual([401, "UNAUTHENTICATED"]);
    expect([participant.status, participant.body.code]).toEqual([403, "FORBIDDEN"]);
  });

  it("publie un brouillon puis refuse de le republier (409)", async () => {
    const published = await post<EventBody>(`/events/${draftId}/publish`, organizerToken);
    const again = await post<ProblemBody>(`/events/${draftId}/publish`, organizerToken);
    const publicView = await fetch(`${baseUrl}/events/${draftId}`);

    expect(published.status).toBe(200);
    expect(published.body.data.status).toBe(EventStatus.PUBLISHED);
    expect([again.status, again.body.code]).toEqual([409, "INVALID_STATE_TRANSITION"]);
    expect(publicView.status).toBe(200);
  });

  it("refuse de publier un brouillon dont la date est passée (422)", async () => {
    const result = await post<ProblemBody>(`/events/${pastDraftId}/publish`, organizerToken);
    const stored = await prisma.event.findUniqueOrThrow({ where: { id: pastDraftId } });

    expect([result.status, result.body.code]).toEqual([422, "VALIDATION_FAILED"]);
    expect(result.body.errors).toEqual([
      { field: "startsAt", code: "PAST_DATE", message: "startsAt must be in the future." },
    ]);
    expect(stored.status).toBe(EventStatus.DRAFT);
  });

  it("refuse de publier un événement annulé (409)", async () => {
    const result = await post<ProblemBody>(`/events/${cancelledId}/publish`, organizerToken);

    expect([result.status, result.body.code]).toEqual([409, "INVALID_STATE_TRANSITION"]);
  });

  it("notifie les inscrits actifs (CONFIRMED et WAITLISTED) quand le lieu d'un événement publié change (US18)", async () => {
    changeNotices.length = 0;

    const patchRes = await fetch(`${baseUrl}/events/${publishedWithRegistrationsId}`, {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${organizerToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ location: "Nouveau Campus, Lyon 7e" }),
    });
    expect(patchRes.status).toBe(200);
    expect(changeNotices).toHaveLength(1);
    expect(changeNotices[0]).toMatchObject({
      eventId: publishedWithRegistrationsId,
      changes: {
        location: { previous: "Lyon", current: "Nouveau Campus, Lyon 7e" },
      },
    });
    expect(changeNotices[0]?.recipients.map((r) => r.userId).sort()).toEqual([aliceId, bobId].sort());
  });

  it("annule l'événement et toutes ses inscriptions dans la même transaction (R7)", async () => {
    const cancelled = await post<EventBody>(`/events/${publishedWithRegistrationsId}/cancel`, organizerToken);
    const registrations = await prisma.registration.findMany({
      where: { eventId: publishedWithRegistrationsId },
      orderBy: { userId: "asc" },
    });

    expect(cancelled.status).toBe(200);
    expect(cancelled.body.data).toMatchObject({
      status: EventStatus.CANCELLED,
      confirmedCount: 0,
      remainingSeats: 1,
    });
    expect(registrations.map(({ status, position }) => ({ status, position }))).toEqual([
      { status: RegistrationStatus.CANCELLED, position: null },
      { status: RegistrationStatus.CANCELLED, position: null },
    ]);
  });

  it("est idempotent : un second appel renvoie 200 avec le même état", async () => {
    const first = await post<EventBody>(`/events/${draftToCancelId}/cancel`, organizerToken);
    const second = await post<EventBody>(`/events/${draftToCancelId}/cancel`, organizerToken);

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(second.body.data).toEqual(first.body.data);
  });

  it("ferme les inscriptions d'un événement annulé", async () => {
    const response = await fetch(`${baseUrl}/events/${publishedWithRegistrationsId}/registrations`, {
      method: "POST",
      headers: { Authorization: `Bearer ${participantToken}` },
    });
    const body = (await response.json()) as ProblemBody;

    expect([response.status, body.code]).toEqual([422, "REGISTRATION_CLOSED"]);
  });

  it("cache le brouillon d'un autre organisateur (404) et protège ses autres événements (403)", async () => {
    const draftPublish = await post<ProblemBody>(`/events/${otherDraftId}/publish`, organizerToken);
    const draftCancel = await post<ProblemBody>(`/events/${otherDraftId}/cancel`, organizerToken);
    const publishedCancel = await post<ProblemBody>(`/events/${otherPublishedId}/cancel`, organizerToken);
    const stillPublished = await prisma.event.findUniqueOrThrow({ where: { id: otherPublishedId } });

    expect([draftPublish.status, draftPublish.body.code]).toEqual([404, "NOT_FOUND"]);
    expect([draftCancel.status, draftCancel.body.code]).toEqual([404, "NOT_FOUND"]);
    expect([publishedCancel.status, publishedCancel.body.code]).toEqual([403, "FORBIDDEN"]);
    expect(stillPublished.status).toBe(EventStatus.PUBLISHED);
  });

  it("laisse son propriétaire annuler son événement publié", async () => {
    const result = await post<EventBody>(`/events/${otherPublishedId}/cancel`, otherOrganizerToken);

    expect(result.status).toBe(200);
    expect(result.body.data.status).toBe(EventStatus.CANCELLED);
  });

  it("duplique un événement annulé en nouveau brouillon (201 + Location) et protège les droits (US26 / SCRUM-68)", async () => {
    const anon = await post<ProblemBody>(`/events/${cancelledId}/duplicate`);
    const participant = await post<ProblemBody>(`/events/${cancelledId}/duplicate`, participantToken);
    const otherDraft = await post<ProblemBody>(`/events/${otherDraftId}/duplicate`, organizerToken);
    const otherCancelled = await post<ProblemBody>(`/events/${otherPublishedId}/duplicate`, organizerToken);
    const malformed = await post<ProblemBody>("/events/not-a-uuid/duplicate", organizerToken);

    expect([anon.status, anon.body.code]).toEqual([401, "UNAUTHENTICATED"]);
    expect([participant.status, participant.body.code]).toEqual([403, "FORBIDDEN"]);
    expect([otherDraft.status, otherDraft.body.code]).toEqual([404, "NOT_FOUND"]);
    expect([otherCancelled.status, otherCancelled.body.code]).toEqual([403, "FORBIDDEN"]);
    expect([malformed.status, malformed.body.code]).toEqual([404, "NOT_FOUND"]);

    const response = await fetch(`${baseUrl}/events/${cancelledId}/duplicate`, {
      method: "POST",
      headers: { Authorization: `Bearer ${organizerToken}` },
    });
    const body = (await response.json()) as EventBody;

    expect(response.status).toBe(201);
    expect(response.headers.get("location")).toBe(`/api/events/${body.data.id}`);
    expect(body.data.id).not.toBe(cancelledId);
    expect(body.data).toMatchObject({
      status: EventStatus.DRAFT,
      confirmedCount: 0,
      waitlistCount: 0,
    });
  });

  it("répond 404 pour un id inconnu ou mal formé", async () => {
    const unknown = await post<ProblemBody>(`/events/${testId(2, 99)}/publish`, organizerToken);
    const malformed = await post<ProblemBody>("/events/not-a-uuid/cancel", organizerToken);

    expect([unknown.status, unknown.body.code]).toEqual([404, "NOT_FOUND"]);
    expect([malformed.status, malformed.body.code]).toEqual([404, "NOT_FOUND"]);
  });
});
