import { randomUUID } from "node:crypto";
import bcrypt from "bcrypt";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "../../generated/prisma/client.js";
import { EventCategory, EventStatus, RegistrationStatus, UserRole } from "../../generated/prisma/enums.js";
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
}

interface Session {
  id: string;
  email: string;
  token: string;
}

interface MyRegistrationsBody {
  data: { eventId: string; status: RegistrationStatus; event: { title: string; status: EventStatus } }[];
}

/**
 * User journeys against the API process (`src/server.ts`), over HTTP only: accounts sign up and log in for real
 * (bcrypt, JWT issued by the API), no token is forged and the database is only touched to provision the organizer
 * and to clean up.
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
    // No API route creates an organizer (sign-up always gives PARTICIPANT): it is provisioned like the seed does.
    await prisma.user.create({
      data: {
        email: organizerEmail,
        displayName: "E2E Organizer",
        role: UserRole.ORGANIZER,
        passwordHash: await bcrypt.hash(PASSWORD, 10),
      },
    });
    server = await startServer(serverEnv());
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

  it("two participants race for the last seat, then the organizer cancels the event for everyone", async () => {
    const organizer = await logIn(organizerEmail);
    const [grace, hedy] = await Promise.all([signUp("grace"), signUp("hedy")]);

    const created = await call("/api/events", {
      method: "POST",
      token: organizer.token,
      body: newEvent("Single seat masterclass", 1),
    });
    const eventPath = `/api/events/${dataOf<EventResource>(created).id}`;
    expect((await call(`${eventPath}/publish`, { method: "POST", token: organizer.token })).status).toBe(200);

    // Both register at the same time: exactly one gets the seat.
    const attempts = await Promise.all(
      [grace, hedy].map(async (participant) => ({
        participant,
        response: await call(`${eventPath}/registrations`, { method: "POST", token: participant.token }),
      })),
    );
    const winners = attempts.filter(({ response }) => response.status === 201);
    const losers = attempts.filter(({ response }) => response.status === 409 && codeOf(response) === "EVENT_FULL");
    expect([winners.length, losers.length]).toEqual([1, 1]);
    const loser = losers[0]?.participant;
    if (loser === undefined) {
      throw new Error("One participant must have been refused.");
    }

    // A second seat lets the other one in; the capacity can then no longer drop below the 2 confirmed seats.
    const enlarged = await call(eventPath, { method: "PATCH", token: organizer.token, body: { capacity: 2 } });
    expect(enlarged.status).toBe(200);
    expect((await call(`${eventPath}/registrations`, { method: "POST", token: loser.token })).status).toBe(201);
    const shrunk = await call(eventPath, { method: "PATCH", token: organizer.token, body: { capacity: 1 } });
    expect([shrunk.status, codeOf(shrunk)]).toEqual([409, "CAPACITY_BELOW_CONFIRMED"]);

    // The organizer cancels: every registration is cancelled with it and the event is frozen.
    const cancelled = await call(`${eventPath}/cancel`, { method: "POST", token: organizer.token });
    expect(cancelled.status).toBe(200);
    expect(dataOf<EventResource>(cancelled)).toMatchObject({ status: EventStatus.CANCELLED, confirmedCount: 0 });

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
