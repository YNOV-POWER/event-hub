import { describe, expect, it, vi } from "vitest";
import { EventCategory, EventStatus, RegistrationStatus } from "../generated/prisma/enums.js";
import { loadOpenApiDocument } from "../src/docs/openapi.js";
import {
  ForbiddenError,
  InvalidStateTransitionError,
  NotFoundError,
  ValidationError,
} from "../src/errors/app-error.js";
import { ConsoleEventChangeNotifier } from "../src/modules/events/event-change.notifier.js";
import type { EventChangeNotice, EventNotificationRecipient } from "../src/modules/events/event-change.notifier.js";
import type { EventChanges, EventDetails, EventPage, NewEventData } from "../src/modules/events/event.model.js";
import type { EventRepository } from "../src/modules/events/event.repository.js";
import { EventService } from "../src/modules/events/event.service.js";

const ORGANIZER_ID = "00000000-0000-4000-8100-000000000001";
const OTHER_ORGANIZER_ID = "00000000-0000-4000-8100-000000000002";
const NOW = new Date("2026-12-04T10:00:00.000Z");
const FUTURE = new Date("2026-12-20T18:00:00.000Z");
const PAST = new Date("2026-11-20T18:00:00.000Z");

function buildEvent(id: string, overrides: Partial<EventDetails> = {}): EventDetails {
  const startsAt = overrides.startsAt ?? FUTURE;
  return {
    id,
    title: "TypeScript Workshop",
    description: "",
    category: EventCategory.WORKSHOP,
    location: "Hub Central, Lyon",
    startsAt,
    endsAt: new Date(startsAt.getTime() + 3 * 3_600_000),
    capacity: 30,
    confirmedCount: 0,
    waitlistCount: 0,
    status: EventStatus.DRAFT,
    organizer: { id: ORGANIZER_ID, displayName: "Grace" },
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

class InMemoryEventRepository implements EventRepository {
  readonly events = new Map<string, EventDetails>();
  readonly recipients = new Map<string, EventNotificationRecipient[]>();
  writes = 0;

  constructor(events: readonly EventDetails[]) {
    for (const event of events) {
      this.events.set(event.id, event);
    }
  }

  findPublished(): Promise<EventPage> {
    return Promise.reject(new Error("Not used by these tests."));
  }

  findByOrganizer(): Promise<EventPage> {
    return Promise.reject(new Error("Not used by these tests."));
  }

  findDashboardEvents(organizerId: string, now: Date): Promise<EventDetails[]> {
    return Promise.resolve(
      [...this.events.values()].filter(
        (event) =>
          event.organizer.id === organizerId &&
          (event.status === EventStatus.DRAFT ||
            (event.status === EventStatus.PUBLISHED && event.endsAt >= now)),
      ),
    );
  }

  findById(id: string): Promise<EventDetails | null> {
    return Promise.resolve(this.events.get(id) ?? null);
  }

  create(data: NewEventData): Promise<EventDetails> {
    const id = `copy-${this.events.size + 1}`;
    const created: EventDetails = {
      id,
      title: data.title,
      description: data.description,
      category: data.category,
      location: data.location,
      startsAt: data.startsAt,
      endsAt: data.endsAt,
      capacity: data.capacity,
      confirmedCount: 0,
      waitlistCount: 0,
      status: data.status,
      organizer: { id: data.organizerId, displayName: "Grace" },
      createdAt: NOW,
      updatedAt: NOW,
    };
    this.events.set(id, created);
    this.writes += 1;
    return Promise.resolve(created);
  }

  update(id: string, decide: (current: EventDetails) => EventChanges): Promise<EventDetails | null> {
    const current = this.events.get(id);
    if (current === undefined) {
      return Promise.resolve(null);
    }
    const definedChanges = Object.fromEntries(
      Object.entries(decide(current)).filter(([, value]) => value !== undefined),
    );
    const updated = { ...current, ...definedChanges };
    this.events.set(id, updated);
    return Promise.resolve(updated);
  }

  findActiveNotificationRecipients(eventId: string): Promise<EventNotificationRecipient[]> {
    return Promise.resolve(this.recipients.get(eventId) ?? []);
  }

  changeStatus(id: string, decide: (current: EventDetails) => EventStatus): Promise<EventDetails | null> {
    const current = this.events.get(id);
    if (current === undefined) {
      return Promise.resolve(null);
    }
    try {
      const status = decide(current);
      if (status === current.status) {
        return Promise.resolve(current);
      }
      const updated: EventDetails = {
        ...current,
        status,
        confirmedCount: status === EventStatus.CANCELLED ? 0 : current.confirmedCount,
      };
      this.events.set(id, updated);
      this.writes += 1;
      return Promise.resolve(updated);
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  }
}

function setup(events: readonly EventDetails[]) {
  const repository = new InMemoryEventRepository(events);
  const notices: EventChangeNotice[] = [];
  const notifier = {
    notifyEventChanged(notice: EventChangeNotice) {
      notices.push(notice);
    },
  };
  const service = new EventService(repository, () => NOW, notifier);
  return { repository, notices, service };
}

describe("EventService.publish (E6, US06)", () => {
  it("publie un brouillon de l'organisateur", async () => {
    const { service, repository } = setup([buildEvent("draft")]);

    const event = await service.publish("draft", ORGANIZER_ID);

    expect(event.status).toBe(EventStatus.PUBLISHED);
    expect(repository.events.get("draft")?.status).toBe(EventStatus.PUBLISHED);
  });

  it("refuse un événement déjà publié ou annulé (409)", async () => {
    const { service } = setup([
      buildEvent("published", { status: EventStatus.PUBLISHED }),
      buildEvent("cancelled", { status: EventStatus.CANCELLED }),
    ]);

    await expect(service.publish("published", ORGANIZER_ID)).rejects.toBeInstanceOf(InvalidStateTransitionError);
    await expect(service.publish("cancelled", ORGANIZER_ID)).rejects.toBeInstanceOf(InvalidStateTransitionError);
  });

  it("revérifie la date future et le lieu (422) sans rien publier", async () => {
    const { service, repository } = setup([buildEvent("past", { startsAt: PAST, location: "  " })]);

    const error = await service.publish("past", ORGANIZER_ID).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ValidationError);
    expect((error as ValidationError).errors).toEqual([
      { field: "startsAt", code: "PAST_DATE", message: "startsAt must be in the future." },
      { field: "location", code: "MIN_LENGTH", message: "location must not be empty." },
    ]);
    expect(repository.events.get("past")?.status).toBe(EventStatus.DRAFT);
  });

  it("cache le brouillon d'un autre organisateur (404) et refuse ses autres événements (403)", async () => {
    const otherOrganizer = { id: OTHER_ORGANIZER_ID, displayName: "Alan" };
    const { service } = setup([
      buildEvent("other-draft", { organizer: otherOrganizer }),
      buildEvent("other-published", { organizer: otherOrganizer, status: EventStatus.PUBLISHED }),
    ]);

    await expect(service.publish("other-draft", ORGANIZER_ID)).rejects.toBeInstanceOf(NotFoundError);
    await expect(service.publish("other-published", ORGANIZER_ID)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("contrôle la propriété avant le statut", async () => {
    const { service } = setup([
      buildEvent("other-cancelled", {
        organizer: { id: OTHER_ORGANIZER_ID, displayName: "Alan" },
        status: EventStatus.CANCELLED,
      }),
    ]);

    await expect(service.publish("other-cancelled", ORGANIZER_ID)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("répond 404 pour un événement inexistant", async () => {
    const { service } = setup([]);

    await expect(service.publish("missing", ORGANIZER_ID)).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe("EventService.cancel (E7, US08)", () => {
  it("annule un événement publié ou un brouillon", async () => {
    const { service } = setup([
      buildEvent("published", { status: EventStatus.PUBLISHED, confirmedCount: 18 }),
      buildEvent("draft"),
    ]);

    const published = await service.cancel("published", ORGANIZER_ID);
    const draft = await service.cancel("draft", ORGANIZER_ID);

    expect(published.status).toBe(EventStatus.CANCELLED);
    expect(published.confirmedCount).toBe(0);
    expect(draft.status).toBe(EventStatus.CANCELLED);
  });

  it("est idempotent : un second appel renvoie le même état sans rien écrire", async () => {
    const { service, repository } = setup([buildEvent("published", { status: EventStatus.PUBLISHED })]);

    const first = await service.cancel("published", ORGANIZER_ID);
    const second = await service.cancel("published", ORGANIZER_ID);

    expect(second).toEqual(first);
    expect(repository.writes).toBe(1);
  });

  it("accepte un événement passé", async () => {
    const { service } = setup([buildEvent("past", { startsAt: PAST, status: EventStatus.PUBLISHED })]);

    await expect(service.cancel("past", ORGANIZER_ID)).resolves.toMatchObject({ status: EventStatus.CANCELLED });
  });

  it("applique les mêmes règles de propriété que la modification", async () => {
    const otherOrganizer = { id: OTHER_ORGANIZER_ID, displayName: "Alan" };
    const { service } = setup([
      buildEvent("other-draft", { organizer: otherOrganizer }),
      buildEvent("other-cancelled", { organizer: otherOrganizer, status: EventStatus.CANCELLED }),
    ]);

    await expect(service.cancel("other-draft", ORGANIZER_ID)).rejects.toBeInstanceOf(NotFoundError);
    await expect(service.cancel("other-cancelled", ORGANIZER_ID)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(service.cancel("missing", ORGANIZER_ID)).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe("Notification de changement de date ou de lieu (US18 / SCRUM-54)", () => {
  const recipient: EventNotificationRecipient = {
    userId: "00000000-0000-4000-8100-000000000003",
    displayName: "Ada",
    email: "ada@example.com",
    status: RegistrationStatus.CONFIRMED,
  };

  it("déclenche le hook de notification quand le lieu ou les dates d'un événement publié changent", async () => {
    const { repository, notices, service } = setup([
      buildEvent("pub", { status: EventStatus.PUBLISHED, confirmedCount: 1 }),
    ]);
    repository.recipients.set("pub", [recipient]);

    const newStart = new Date("2026-12-22T18:00:00.000Z");
    const newEnd = new Date("2026-12-22T21:00:00.000Z");

    await service.update("pub", ORGANIZER_ID, {
      location: "Salle Bellecour, Lyon",
      startsAt: newStart,
      endsAt: newEnd,
    });

    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({
      eventId: "pub",
      eventTitle: "TypeScript Workshop",
      changedAt: NOW,
      changes: {
        location: { previous: "Hub Central, Lyon", current: "Salle Bellecour, Lyon" },
        startsAt: { previous: FUTURE, current: newStart },
        endsAt: { previous: new Date(FUTURE.getTime() + 3 * 3_600_000), current: newEnd },
      },
      recipients: [recipient],
    });
  });

  it("ne notifie pas pour un brouillon, un changement hors date/lieu, une valeur identique ou sans inscrit", async () => {
    const { repository, notices, service } = setup([
      buildEvent("pub", { status: EventStatus.PUBLISHED, confirmedCount: 1 }),
      buildEvent("draft", { status: EventStatus.DRAFT }),
      buildEvent("empty", { status: EventStatus.PUBLISHED, confirmedCount: 0 }),
    ]);
    repository.recipients.set("pub", [recipient]);
    repository.recipients.set("draft", [recipient]);

    await service.update("pub", ORGANIZER_ID, { title: "Nouveau titre", capacity: 40 });
    await service.update("pub", ORGANIZER_ID, { location: "Hub Central, Lyon" });
    await service.update("draft", ORGANIZER_ID, { location: "Autre salle" });
    await service.update("empty", ORGANIZER_ID, { location: "Autre salle" });

    expect(notices).toHaveLength(0);
  });

  it("journalise un JSON structuré sans fuite d'email avec ConsoleEventChangeNotifier", () => {
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => undefined);
    try {
      const notifier = new ConsoleEventChangeNotifier();
      notifier.notifyEventChanged({
        eventId: "pub",
        eventTitle: "TypeScript Workshop",
        changedAt: NOW,
        changes: { location: { previous: "A", current: "B" } },
        recipients: [recipient],
      });

      expect(infoSpy).toHaveBeenCalledTimes(1);
      const logged = String(infoSpy.mock.calls[0]?.[0]);
      expect(logged).toContain("event.schedule_or_location_changed");
      expect(logged).toContain(recipient.userId);
      expect(logged).not.toContain(recipient.email);
    } finally {
      infoSpy.mockRestore();
    }
  });
});

describe("EventService.duplicate (US26 / SCRUM-68)", () => {
  it("duplique un événement annulé ou publié en nouveau brouillon sans copier les inscriptions", async () => {
    const { service, repository } = setup([
      buildEvent("cancelled", {
        title: "Concert d'hiver",
        description: "Programme spécial",
        status: EventStatus.CANCELLED,
        confirmedCount: 12,
        waitlistCount: 3,
      }),
    ]);

    const copy = await service.duplicate("cancelled", ORGANIZER_ID);

    expect(copy.id).not.toBe("cancelled");
    expect(copy).toMatchObject({
      title: "Concert d'hiver (copie)",
      description: "Programme spécial",
      status: EventStatus.DRAFT,
      confirmedCount: 0,
      waitlistCount: 0,
      organizer: { id: ORGANIZER_ID },
    });
    expect(repository.writes).toBe(1);
  });

  it("tronque proprement le titre dupliqué pour rester sous 120 caractères", async () => {
    const longTitle = "A".repeat(120);
    const { service } = setup([buildEvent("long", { title: longTitle, status: EventStatus.PUBLISHED })]);

    const copy = await service.duplicate("long", ORGANIZER_ID);

    expect(copy.title.length).toBeLessThanOrEqual(120);
    expect(copy.title.endsWith(" (copie)")).toBe(true);
  });

  it("applique les règles de propriété (404 pour un brouillon d'autrui ou inconnu, 403 pour un publié d'autrui)", async () => {
    const otherOrganizer = { id: OTHER_ORGANIZER_ID, displayName: "Alan" };
    const { service } = setup([
      buildEvent("other-draft", { organizer: otherOrganizer, status: EventStatus.DRAFT }),
      buildEvent("other-pub", { organizer: otherOrganizer, status: EventStatus.PUBLISHED }),
    ]);

    await expect(service.duplicate("other-draft", ORGANIZER_ID)).rejects.toBeInstanceOf(NotFoundError);
    await expect(service.duplicate("other-pub", ORGANIZER_ID)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(service.duplicate("missing", ORGANIZER_ID)).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe("EventService.getOrganizerDashboard (US27 / SCRUM-70)", () => {
  it("calcule les métriques agrégées, limite upcomingEvents à 4 et identifie les alertes", async () => {
    const dec10 = new Date("2026-12-10T18:00:00.000Z");
    const dec15 = new Date("2026-12-15T18:00:00.000Z");
    const jan05 = new Date("2027-01-05T18:00:00.000Z");
    const jan12 = new Date("2027-01-12T18:00:00.000Z");
    const jan20 = new Date("2027-01-20T18:00:00.000Z");
    const otherOrganizer = { id: OTHER_ORGANIZER_ID, displayName: "Alan" };

    const { service } = setup([
      buildEvent("e1", { status: EventStatus.PUBLISHED, startsAt: dec10, capacity: 10, confirmedCount: 10, waitlistCount: 3 }),
      buildEvent("e2", { status: EventStatus.PUBLISHED, startsAt: dec15, capacity: 20, confirmedCount: 16, waitlistCount: 1 }),
      buildEvent("e3", { status: EventStatus.PUBLISHED, startsAt: jan05, capacity: 50, confirmedCount: 10, waitlistCount: 0 }),
      buildEvent("e4", { status: EventStatus.PUBLISHED, startsAt: jan12, capacity: 10, confirmedCount: 2, waitlistCount: 0 }),
      buildEvent("e5", { status: EventStatus.PUBLISHED, startsAt: jan20, capacity: 10, confirmedCount: 2, waitlistCount: 0 }),
      buildEvent("draft-1", { status: EventStatus.DRAFT, startsAt: dec15 }),
      buildEvent("past-pub", { status: EventStatus.PUBLISHED, startsAt: PAST, endsAt: new Date(PAST.getTime() + 3_600_000) }),
      buildEvent("cancelled", { status: EventStatus.CANCELLED, startsAt: dec10 }),
      buildEvent("other-pub", { status: EventStatus.PUBLISHED, startsAt: dec10, organizer: otherOrganizer, waitlistCount: 9 }),
    ]);

    const dashboard = await service.getOrganizerDashboard(ORGANIZER_ID);

    expect(dashboard.metrics).toEqual({
      upcomingPublishedCount: 5,
      upcomingThisMonthCount: 2,
      draftsCount: 1,
      totalConfirmedCount: 40,
      totalCapacity: 100,
      averageFillPercent: 40,
      totalWaitlistCount: 4,
      waitlistEventsCount: 2,
    });
    expect(dashboard.upcomingEvents.map((e) => e.id)).toEqual(["e1", "e2", "e3", "e4"]);
    expect(dashboard.drafts.map((e) => e.id)).toEqual(["draft-1"]);
    expect(dashboard.highlights.almostFullEvent?.id).toBe("e1");
    expect(dashboard.highlights.topWaitlistedEvent?.id).toBe("e1");
  });

  it("renvoie des compteurs à zéro et averageFillPercent=null pour un organisateur sans événement", async () => {
    const { service } = setup([]);

    const dashboard = await service.getOrganizerDashboard(ORGANIZER_ID);

    expect(dashboard).toEqual({
      metrics: {
        upcomingPublishedCount: 0,
        upcomingThisMonthCount: 0,
        draftsCount: 0,
        totalConfirmedCount: 0,
        totalCapacity: 0,
        averageFillPercent: null,
        totalWaitlistCount: 0,
        waitlistEventsCount: 0,
      },
      upcomingEvents: [],
      drafts: [],
      highlights: {
        almostFullEvent: null,
        topWaitlistedEvent: null,
      },
    });
  });
});

describe("Documentation OpenAPI", () => {
  it("décrit la publication, l'annulation et le tableau de bord organisateur", () => {
    const doc = loadOpenApiDocument() as {
      paths?: Record<string, { post?: { operationId?: string }; get?: { operationId?: string } }>;
    };

    expect(doc.paths?.["/events/{id}/publish"]?.post?.operationId).toBe("publishEvent");
    expect(doc.paths?.["/events/{id}/cancel"]?.post?.operationId).toBe("cancelEvent");
    expect(doc.paths?.["/me/dashboard"]?.get?.operationId).toBe("getOrganizerDashboard");
  });
});
