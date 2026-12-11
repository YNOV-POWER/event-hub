import { createServer } from "node:http";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { SignJWT } from "jose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "../generated/prisma/client.js";
import { EventCategory, EventStatus, RegistrationStatus, UserRole } from "../generated/prisma/enums.js";
import { createApp } from "../src/app.js";
import { createPrismaClient } from "../src/lib/prisma.js";
import type { EventResponse, OrganizerDashboardResponse } from "../src/modules/events/event.presenter.js";

const DATABASE_URL =
  process.env["DATABASE_URL"] ?? "postgresql://eventhub:eventhub@localhost:5432/eventhub";
const TEST_JWT_SECRET = "dashboard-test-secret-with-at-least-32-chars";
const JWT_KEY = new TextEncoder().encode(TEST_JWT_SECRET);

/** Dedicated UUID namespace (`8994`) so tests never collide with seed or other integration suites. */
function testId(kind: 1 | 2, index: number): string {
  return `00000000-0000-4000-8994-${String(kind * 100 + index).padStart(12, "0")}`;
}

async function signToken(userId: string, role: UserRole): Promise<string> {
  return new SignJWT({ role })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(userId)
    .setIssuedAt()
    .setExpirationTime("1h")
    .sign(JWT_KEY);
}

interface DashboardBody {
  data: OrganizerDashboardResponse;
}

interface EventBody {
  data: EventResponse;
}

interface ProblemBody {
  code: string;
  status: number;
}

describe("Organizer dashboard API — GET /api/me/dashboard (US27 / SCRUM-70)", () => {
  let prisma: PrismaClient;
  let server: Server;
  let baseUrl = "";

  const organizerId = testId(1, 1);
  const emptyOrganizerId = testId(1, 2);
  const otherOrganizerId = testId(1, 3);
  const participantAId = testId(1, 4);
  const participantBId = testId(1, 5);
  const participantCId = testId(1, 6);
  const allUserIds = [
    organizerId,
    emptyOrganizerId,
    otherOrganizerId,
    participantAId,
    participantBId,
    participantCId,
  ];

  const fullEventId = testId(2, 1);
  const openEventId = testId(2, 2);
  const draftEventId = testId(2, 3);
  const pastEventId = testId(2, 4);
  const cancelledEventId = testId(2, 5);
  const otherOrgEventId = testId(2, 6);
  const allEventIds = [
    fullEventId,
    openEventId,
    draftEventId,
    pastEventId,
    cancelledEventId,
    otherOrgEventId,
  ];

  async function cleanup(): Promise<void> {
    await prisma.registration.deleteMany({
      where: { OR: [{ eventId: { in: allEventIds } }, { userId: { in: allUserIds } }] },
    });
    await prisma.event.deleteMany({ where: { id: { in: allEventIds } } });
    await prisma.user.deleteMany({ where: { id: { in: allUserIds } } });
  }

  beforeAll(async () => {
    prisma = createPrismaClient(DATABASE_URL);
    await cleanup();

    const now = Date.now();
    const hourMs = 3_600_000;
    const dayMs = 24 * hourMs;

    await prisma.user.createMany({
      data: [
        { id: organizerId, email: "org.dash@example.com", passwordHash: "!t", displayName: "Grace Dash", role: UserRole.ORGANIZER },
        { id: emptyOrganizerId, email: "empty.dash@example.com", passwordHash: "!t", displayName: "Empty Dash", role: UserRole.ORGANIZER },
        { id: otherOrganizerId, email: "other.dash@example.com", passwordHash: "!t", displayName: "Alan Dash", role: UserRole.ORGANIZER },
        { id: participantAId, email: "a.dash@example.com", passwordHash: "!t", displayName: "Ada", role: UserRole.PARTICIPANT },
        { id: participantBId, email: "b.dash@example.com", passwordHash: "!t", displayName: "Bob", role: UserRole.PARTICIPANT },
        { id: participantCId, email: "c.dash@example.com", passwordHash: "!t", displayName: "Chloe", role: UserRole.PARTICIPANT },
      ],
    });

    await prisma.event.createMany({
      data: [
        {
          id: fullEventId,
          title: "Full Workshop",
          description: "",
          category: EventCategory.WORKSHOP,
          location: "Lyon",
          startsAt: new Date(now + 2 * dayMs),
          endsAt: new Date(now + 2 * dayMs + 2 * hourMs),
          capacity: 1,
          status: EventStatus.PUBLISHED,
          organizerId,
        },
        {
          id: openEventId,
          title: "Next Month Conference",
          description: "",
          category: EventCategory.CONFERENCE,
          location: "Lyon",
          startsAt: new Date(now + 45 * dayMs),
          endsAt: new Date(now + 45 * dayMs + 4 * hourMs),
          capacity: 19,
          status: EventStatus.PUBLISHED,
          organizerId,
        },
        {
          id: draftEventId,
          title: "Upcoming Draft",
          description: "",
          category: EventCategory.OTHER,
          location: "Lyon",
          startsAt: new Date(now + 10 * dayMs),
          endsAt: new Date(now + 10 * dayMs + 2 * hourMs),
          capacity: 25,
          status: EventStatus.DRAFT,
          organizerId,
        },
        {
          id: pastEventId,
          title: "Past Published",
          description: "",
          category: EventCategory.CONCERT,
          location: "Lyon",
          startsAt: new Date(now - 5 * dayMs),
          endsAt: new Date(now - 5 * dayMs + 2 * hourMs),
          capacity: 50,
          status: EventStatus.PUBLISHED,
          organizerId,
        },
        {
          id: cancelledEventId,
          title: "Cancelled Event",
          description: "",
          category: EventCategory.OTHER,
          location: "Lyon",
          startsAt: new Date(now + 6 * dayMs),
          endsAt: new Date(now + 6 * dayMs + 2 * hourMs),
          capacity: 30,
          status: EventStatus.CANCELLED,
          organizerId,
        },
        {
          id: otherOrgEventId,
          title: "Other Organizer Event",
          description: "",
          category: EventCategory.WORKSHOP,
          location: "Paris",
          startsAt: new Date(now + 3 * dayMs),
          endsAt: new Date(now + 3 * dayMs + 2 * hourMs),
          capacity: 10,
          status: EventStatus.PUBLISHED,
          organizerId: otherOrganizerId,
        },
      ],
    });

    await prisma.registration.createMany({
      data: [
        // Full Workshop: 1 confirmed + 2 waitlisted
        { eventId: fullEventId, userId: participantAId, status: RegistrationStatus.CONFIRMED, position: null },
        { eventId: fullEventId, userId: participantBId, status: RegistrationStatus.WAITLISTED, position: 1 },
        { eventId: fullEventId, userId: participantCId, status: RegistrationStatus.WAITLISTED, position: 2 },
        // Next Month Conference: 1 confirmed
        { eventId: openEventId, userId: participantAId, status: RegistrationStatus.CONFIRMED, position: null },
        // Other organizer event: 1 waitlisted (must never leak into organizerId's dashboard)
        { eventId: otherOrgEventId, userId: participantAId, status: RegistrationStatus.WAITLISTED, position: 1 },
      ],
    });

    const app = createApp({ prisma, jwtSecret: TEST_JWT_SECRET });
    server = createServer(app);
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  });

  afterAll(async () => {
    if (server !== undefined) {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    }
    if (prisma !== undefined) {
      await cleanup();
      await prisma.$disconnect();
    }
  });

  it("exige authentification (401), rôle ORGANIZER (403) et rejette les query params inconnus (400)", async () => {
    const anon = await fetch(`${baseUrl}/me/dashboard`);
    expect(anon.status).toBe(401);

    const participantToken = await signToken(participantAId, UserRole.PARTICIPANT);
    const forbidden = await fetch(`${baseUrl}/me/dashboard`, {
      headers: { Authorization: `Bearer ${participantToken}` },
    });
    expect(forbidden.status).toBe(403);

    const orgToken = await signToken(organizerId, UserRole.ORGANIZER);
    const badQuery = await fetch(`${baseUrl}/me/dashboard?foo=bar`, {
      headers: { Authorization: `Bearer ${orgToken}` },
    });
    const badBody = (await badQuery.json()) as ProblemBody;
    expect(badQuery.status).toBe(400);
    expect(badBody.code).toBe("INVALID_QUERY_PARAM");
  });

  it("agrège uniquement les événements de l'organisateur connecté avec waitlistCount et alertes", async () => {
    const orgToken = await signToken(organizerId, UserRole.ORGANIZER);
    const res = await fetch(`${baseUrl}/me/dashboard`, {
      headers: { Authorization: `Bearer ${orgToken}` },
    });
    const body = (await res.json()) as DashboardBody;

    expect(res.status).toBe(200);
    expect(body.data.metrics).toMatchObject({
      upcomingPublishedCount: 2,
      draftsCount: 1,
      totalConfirmedCount: 2,
      totalCapacity: 20,
      averageFillPercent: 10,
      totalWaitlistCount: 2,
      waitlistEventsCount: 1,
    });
    expect(body.data.upcomingEvents.map((e) => e.id)).toEqual([fullEventId, openEventId]);
    expect(body.data.upcomingEvents[0]?.waitlistCount).toBe(2);
    expect(body.data.upcomingEvents[1]?.waitlistCount).toBe(0);
    expect(body.data.drafts.map((e) => e.id)).toEqual([draftEventId]);
    expect(body.data.highlights.almostFullEvent?.id).toBe(fullEventId);
    expect(body.data.highlights.topWaitlistedEvent?.id).toBe(fullEventId);

    // Vérifie aussi que waitlistCount est exposé sur GET /api/events/:id
    const detailRes = await fetch(`${baseUrl}/events/${fullEventId}`);
    const detailBody = (await detailRes.json()) as EventBody;
    expect(detailRes.status).toBe(200);
    expect(detailBody.data.waitlistCount).toBe(2);
  });

  it("renvoie un tableau de bord vide pour un organisateur sans événement", async () => {
    const emptyToken = await signToken(emptyOrganizerId, UserRole.ORGANIZER);
    const res = await fetch(`${baseUrl}/me/dashboard`, {
      headers: { Authorization: `Bearer ${emptyToken}` },
    });
    const body = (await res.json()) as DashboardBody;

    expect(res.status).toBe(200);
    expect(body.data.metrics).toEqual({
      upcomingPublishedCount: 0,
      upcomingThisMonthCount: 0,
      draftsCount: 0,
      totalConfirmedCount: 0,
      totalCapacity: 0,
      averageFillPercent: null,
      totalWaitlistCount: 0,
      waitlistEventsCount: 0,
    });
    expect(body.data.upcomingEvents).toEqual([]);
    expect(body.data.drafts).toEqual([]);
    expect(body.data.highlights).toEqual({
      almostFullEvent: null,
      topWaitlistedEvent: null,
    });
  });
});
