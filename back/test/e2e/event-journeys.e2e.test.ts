import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "../../generated/prisma/client.js";
import { EventCategory, EventStatus, RegistrationStatus } from "../../generated/prisma/enums.js";
import { createPrismaClient } from "../../src/lib/prisma.js";
import { DAY_MS, HOUR_MS, deleteUsersAndTheirData } from "../support/fixtures.js";
import { DATABASE_URL, request } from "../support/http.js";
import type { ApiResponse, RequestOptions } from "../support/http.js";
import { serverEnv, startServer } from "./support/server.js";
import type { RunningServer } from "./support/server.js";

/** Every account of these journeys uses this domain: setup and teardown delete them and all their data. */
const DOMAIN = "@e2e.example.com";
const PASSWORD = "correct horse battery";
/** Unique per run: event titles carry it, so catalogue searches only see this run's events. */
const RUN = randomUUID().slice(0, 8);

interface EventResource {
  id: string;
  title: string;
  status: EventStatus;
  capacity: number;
  confirmedCount: number;
  remainingSeats: number;
  waitlistCount: number;
}

interface RegistrationResource {
  userId: string;
  status: RegistrationStatus;
  position: number | null;
}

interface Session {
  id: string;
  email: string;
  token: string;
}

interface MyRegistrationsBody {
  data: {
    eventId: string;
    status: RegistrationStatus;
    position: number | null;
    promotedAt: string | null;
    event: { title: string; status: EventStatus };
  }[];
}

/**
 * User journeys against the API process (`src/server.ts`), over HTTP only: accounts sign up and log in for real
 * (bcrypt, JWT issued by the API), the organizer gets their role through the API too, no token is forged and the
 * database is only touched to clean up.
 */
describe("Event journeys (e2e)", () => {
  let prisma: PrismaClient;
  let server: RunningServer;
  const organizerEmail = `organizer-${RUN}${DOMAIN}`;

  const call = (path: string, options?: RequestOptions) => request(server.origin, path, options);
  const dataOf = <T>(response: ApiResponse) => response.json<{ data: T }>().data;
  const codeOf = (response: ApiResponse) => response.json<{ code: string }>().code;

  async function cleanup(): Promise<void> {
    const users = await prisma.user.findMany({ where: { email: { endsWith: DOMAIN } }, select: { id: true } });
    await deleteUsersAndTheirData(
      prisma,
      users.map((user) => user.id),
    );
  }

  async function logIn(email: string): Promise<Session> {
    const response = await call("/api/auth/login", { method: "POST", body: { email, password: PASSWORD } });
    expect(response.status).toBe(200);
    const { accessToken, user } = dataOf<{ accessToken: string; user: { id: string } }>(response);
    return { id: user.id, email, token: accessToken };
  }

  async function signUp(name: string): Promise<Session> {
    const email = `${name}-${RUN}${DOMAIN}`;
    const response = await call("/api/auth/register", {
      method: "POST",
      body: { email, password: PASSWORD, displayName: name },
    });
    expect(response.status).toBe(201);
    return logIn(email);
  }

  function newEvent(title: string, capacity: number) {
    const startsAt = Date.now() + 14 * DAY_MS;
    return {
      title: `${title} ${RUN}`,
      category: EventCategory.WORKSHOP,
      location: "Hub Central, Lyon",
      startsAt: new Date(startsAt).toISOString(),
      endsAt: new Date(startsAt + 3 * HOUR_MS).toISOString(),
      capacity,
    };
  }

  async function catalogueIds(): Promise<string[]> {
    const response = await call(`/api/events?q=${RUN}`);
    expect(response.status).toBe(200);
    return dataOf<EventResource[]>(response).map((event) => event.id);
  }

  beforeAll(async () => {
    prisma = createPrismaClient(DATABASE_URL);
    await cleanup();
    server = await startServer(serverEnv());
    // Sign-up always gives PARTICIPANT: the organizer upgrades their own account (US22), then logs in again.
    const participant = await signUp("organizer");
    expect(participant.email).toBe(organizerEmail);
    const upgraded = await call("/api/me/organizer-role", { method: "POST", token: participant.token });
    expect(upgraded.status).toBe(200);
  });

  afterAll(async () => {
    await server.stop();
    await cleanup();
    await prisma.$disconnect();
  });

  it("an organizer publishes an event; a participant signs up, registers, then cancels", async () => {
    const organizer = await logIn(organizerEmail);
    const ada = await signUp("ada");

    // The organizer creates a draft: only they can see it.
    const created = await call("/api/events", {
      method: "POST",
      token: organizer.token,
      body: newEvent("TypeScript workshop", 30),
    });
    expect(created.status).toBe(201);
    const draft = dataOf<EventResource>(created);
    const eventPath = `/api/events/${draft.id}`;
    expect(created.headers.get("location")).toBe(eventPath);
    expect(draft.status).toBe(EventStatus.DRAFT);
    expect((await call(eventPath, { token: organizer.token })).status).toBe(200);
    expect((await call(eventPath, { token: ada.token })).status).toBe(404);
    expect((await call(`${eventPath}/registrations`, { method: "POST", token: ada.token })).status).toBe(404);
    expect(await catalogueIds()).not.toContain(draft.id);

    // A participant cannot create events.
    const byParticipant = await call("/api/events", { method: "POST", token: ada.token, body: newEvent("Nope", 5) });
    expect([byParticipant.status, codeOf(byParticipant)]).toEqual([403, "FORBIDDEN"]);

    // The organizer edits then publishes it: it joins the public catalogue.
    const edited = await call(eventPath, {
      method: "PATCH",
      token: organizer.token,
      body: { title: `Advanced TypeScript workshop ${RUN}`, capacity: 20 },
    });
    expect(edited.status).toBe(200);
    const published = await call(`${eventPath}/publish`, { method: "POST", token: organizer.token });
    expect(published.status).toBe(200);
    expect(dataOf<EventResource>(published)).toMatchObject({ status: EventStatus.PUBLISHED, capacity: 20 });
    expect(await catalogueIds()).toContain(draft.id);

    // Ada registers: a seat is taken and the event shows in her upcoming registrations.
    const registered = await call(`${eventPath}/registrations`, {
      method: "POST",
      token: ada.token,
      body: { participantName: "ada", email: ada.email },
    });
    expect(registered.status).toBe(201);
    expect(dataOf<{ userId: string; status: RegistrationStatus }>(registered)).toMatchObject({
      userId: ada.id,
      status: RegistrationStatus.CONFIRMED,
    });
    expect(dataOf<EventResource>(await call(eventPath))).toMatchObject({ confirmedCount: 1, remainingSeats: 19 });
    const upcoming = (await call("/api/me/registrations?timeframe=upcoming", { token: ada.token })).json<MyRegistrationsBody>();
    expect(upcoming.data.map(({ eventId, status, event }) => ({ eventId, status, title: event.title }))).toEqual([
      { eventId: draft.id, status: RegistrationStatus.CONFIRMED, title: `Advanced TypeScript workshop ${RUN}` },
    ]);

    // The organizer sees her in the registrant list and in the CSV export; she cannot see them herself.
    const registrants = await call(`${eventPath}/registrations`, { token: organizer.token });
    expect(dataOf<{ email: string }[]>(registrants).map((registrant) => registrant.email)).toEqual([ada.email]);
    const csv = await call(`${eventPath}/registrations/export`, { token: organizer.token });
    expect(csv.status).toBe(200);
    expect(csv.headers.get("content-disposition")).toBe(
      `attachment; filename="registrations-advanced-typescript-workshop-${RUN}.csv"`,
    );
    expect(csv.text).toContain(`ada,${ada.email},CONFIRMED,,`);
    expect((await call(`${eventPath}/registrations`, { token: ada.token })).status).toBe(403);

    // Ada cancels: the seat is freed, twice is harmless, and the registration moves to her past ones.
    expect((await call(`${eventPath}/registrations/me`, { method: "DELETE", token: ada.token })).status).toBe(204);
    expect((await call(`${eventPath}/registrations/me`, { method: "DELETE", token: ada.token })).status).toBe(204);
    expect(dataOf<EventResource>(await call(eventPath))).toMatchObject({ confirmedCount: 0, remainingSeats: 20 });
    expect(dataOf<unknown[]>(await call(`${eventPath}/registrations`, { token: organizer.token }))).toEqual([]);
    const past = (await call("/api/me/registrations?timeframe=past", { token: ada.token })).json<MyRegistrationsBody>();
    expect(past.data.map(({ eventId, status }) => ({ eventId, status }))).toEqual([
      { eventId: draft.id, status: RegistrationStatus.CANCELLED },
    ]);
  });

  it("two participants race for the last seat, the waitlist moves up, then the organizer cancels the event", async () => {
    const organizer = await logIn(organizerEmail);
    const [grace, hedy] = await Promise.all([signUp("grace"), signUp("hedy")]);

    const created = await call("/api/events", {
      method: "POST",
      token: organizer.token,
      body: newEvent("Single seat masterclass", 1),
    });
    const eventPath = `/api/events/${dataOf<EventResource>(created).id}`;
    expect((await call(`${eventPath}/publish`, { method: "POST", token: organizer.token })).status).toBe(200);

    // Both register at the same time: exactly one gets the seat, the other is first on the waitlist (US20).
    const attempts = await Promise.all(
      [grace, hedy].map(async (participant) => {
        const response = await call(`${eventPath}/registrations`, { method: "POST", token: participant.token });
        expect(response.status).toBe(201);
        return { participant, registration: dataOf<RegistrationResource>(response) };
      }),
    );
    const winner = attempts.find(({ registration }) => registration.status === RegistrationStatus.CONFIRMED);
    const queued = attempts.find(({ registration }) => registration.status === RegistrationStatus.WAITLISTED);
    expect([winner?.registration.position, queued?.registration.position]).toEqual([null, 1]);
    if (winner === undefined || queued === undefined) {
      throw new Error("One participant must be confirmed and the other waitlisted.");
    }
    expect(dataOf<EventResource>(await call(eventPath))).toMatchObject({
      confirmedCount: 1,
      remainingSeats: 0,
      waitlistCount: 1,
    });

    // The winner cancels: the seat goes to the first one waiting, with nothing for them to do (US21).
    const leave = await call(`${eventPath}/registrations/me`, { method: "DELETE", token: winner.participant.token });
    expect(leave.status).toBe(204);
    expect(dataOf<EventResource>(await call(eventPath))).toMatchObject({ confirmedCount: 1, waitlistCount: 0 });
    const promoted = (
      await call("/api/me/registrations?timeframe=upcoming", { token: queued.participant.token })
    ).json<MyRegistrationsBody>();
    expect(promoted.data.map(({ status, position }) => ({ status, position }))).toEqual([
      { status: RegistrationStatus.CONFIRMED, position: null },
    ]);
    expect(typeof promoted.data[0]?.promotedAt).toBe("string");

    // Registering again puts the former winner back in the queue, behind the confirmed participant.
    const rejoined = await call(`${eventPath}/registrations`, { method: "POST", token: winner.participant.token });
    expect(rejoined.status).toBe(201);
    expect(dataOf<RegistrationResource>(rejoined)).toMatchObject({ status: RegistrationStatus.WAITLISTED, position: 1 });
    const registrants = dataOf<{ email: string; status: RegistrationStatus }[]>(
      await call(`${eventPath}/registrations`, { token: organizer.token }),
    );
    expect(registrants.map(({ email, status }) => ({ email, status }))).toEqual([
      { email: queued.participant.email, status: RegistrationStatus.CONFIRMED },
      { email: winner.participant.email, status: RegistrationStatus.WAITLISTED },
    ]);

    // The organizer cancels: every registration is cancelled with it and the event is frozen.
    const cancelled = await call(`${eventPath}/cancel`, { method: "POST", token: organizer.token });
    expect(cancelled.status).toBe(200);
    expect(dataOf<EventResource>(cancelled)).toMatchObject({
      status: EventStatus.CANCELLED,
      confirmedCount: 0,
      waitlistCount: 0,
    });

    for (const participant of [grace, hedy]) {
      const past = (await call("/api/me/registrations?timeframe=past", { token: participant.token })).json<MyRegistrationsBody>();
      expect(past.data.map(({ status, event }) => ({ status, eventStatus: event.status }))).toEqual([
        { status: RegistrationStatus.CANCELLED, eventStatus: EventStatus.CANCELLED },
      ]);
      const again = await call(`${eventPath}/registrations`, { method: "POST", token: participant.token });
      expect([again.status, codeOf(again)]).toEqual([422, "REGISTRATION_CLOSED"]);
    }

    const edit = await call(eventPath, { method: "PATCH", token: organizer.token, body: { title: "Revived" } });
    expect([edit.status, codeOf(edit)]).toEqual([409, "EVENT_NOT_EDITABLE"]);
    expect(dataOf<EventResource>(await call(eventPath)).status).toBe(EventStatus.CANCELLED);
    expect(await catalogueIds()).not.toContain(dataOf<EventResource>(created).id);
  });
});
