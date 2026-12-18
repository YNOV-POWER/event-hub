import type {
  EventItem,
  EventListResponse,
  EventRegistrant,
  EventRegistrantsResponse,
  MyRegistrationItem,
  MyRegistrationsResponse,
  OrganizerDashboardResponse,
} from "@/api/client";

/**
 * Jeux de données alignés sur `back/prisma/seed.ts` (UUIDs déterministes et catégories du contrat).
 * Réutilisés dans les stories Storybook, les handlers MSW et les tests Vitest.
 */
export const MOCK_EVENTS: readonly EventItem[] = [
  {
    id: "00000000-0000-4000-8200-000000000001",
    title: "TypeScript Workshop",
    description:
      "Hands-on session: strict typing, generics and narrowing on a real codebase.",
    category: "WORKSHOP",
    location: "Hub Central, 12 rue de la République, Lyon",
    startsAt: "2026-12-10T17:00:00.000Z",
    endsAt: "2026-12-10T20:00:00.000Z",
    capacity: 30,
    confirmedCount: 18,
    remainingSeats: 12,
    status: "PUBLISHED",
    organizer: {
      id: "00000000-0000-4000-8100-000000000001",
      displayName: "Grace",
    },
    createdAt: "2026-11-16T09:05:00.000Z",
    updatedAt: "2026-11-16T09:05:00.000Z",
  },
  {
    id: "00000000-0000-4000-8200-000000000003",
    title: "Jazz au parc",
    description: "Trio acoustique en plein air. Places limitées.",
    category: "CONCERT",
    location: "Kiosque du parc, Lyon 6e",
    startsAt: "2026-12-12T19:00:00.000Z",
    endsAt: "2026-12-12T21:00:00.000Z",
    capacity: 3,
    confirmedCount: 3,
    remainingSeats: 0,
    status: "PUBLISHED",
    organizer: {
      id: "00000000-0000-4000-8100-000000000002",
      displayName: "Alan",
    },
    createdAt: "2026-11-16T09:05:00.000Z",
    updatedAt: "2026-11-16T09:05:00.000Z",
  },
  {
    id: "00000000-0000-4000-8200-000000000002",
    title: "Conférence Web & Accessibilité",
    description:
      "Une journée de talks sur le RGAA, les lecteurs d'écran et le design inclusif.",
    category: "CONFERENCE",
    location: "Centre des congrès, Lyon 6e",
    startsAt: "2026-12-15T08:00:00.000Z",
    endsAt: "2026-12-15T16:00:00.000Z",
    capacity: 200,
    confirmedCount: 197,
    remainingSeats: 3,
    status: "PUBLISHED",
    organizer: {
      id: "00000000-0000-4000-8100-000000000001",
      displayName: "Grace",
    },
    createdAt: "2026-11-16T09:05:00.000Z",
    updatedAt: "2026-11-16T09:05:00.000Z",
  },
  {
    id: "00000000-0000-4000-8200-000000000005",
    title: "Meetup Node.js",
    description: "Deux talks courts puis échanges autour d'un verre.",
    category: "OTHER",
    location: "Espace coworking, Lyon 7e",
    startsAt: "2026-12-18T18:00:00.000Z",
    endsAt: "2026-12-18T20:00:00.000Z",
    capacity: 50,
    confirmedCount: 5,
    remainingSeats: 45,
    status: "PUBLISHED",
    organizer: {
      id: "00000000-0000-4000-8100-000000000001",
      displayName: "Grace",
    },
    createdAt: "2026-11-16T09:05:00.000Z",
    updatedAt: "2026-11-16T09:05:00.000Z",
  },
  {
    id: "00000000-0000-4000-8200-000000000012",
    title: "Concert d'hiver",
    description: "Annulé pour raisons techniques.",
    category: "CONCERT",
    location: "Salle des fêtes, Villeurbanne",
    startsAt: "2026-12-20T20:00:00.000Z",
    endsAt: "2026-12-20T22:00:00.000Z",
    capacity: 100,
    confirmedCount: 0,
    remainingSeats: 100,
    status: "CANCELLED",
    organizer: {
      id: "00000000-0000-4000-8100-000000000002",
      displayName: "Alan",
    },
    createdAt: "2026-11-16T09:05:00.000Z",
    updatedAt: "2026-11-16T09:05:00.000Z",
  },
];

export const OPEN_EVENT = MOCK_EVENTS[0]!;
export const FULL_EVENT = MOCK_EVENTS[1]!;
export const FEW_SEATS_EVENT = MOCK_EVENTS[2]!;
export const OTHER_EVENT = MOCK_EVENTS[3]!;
export const CANCELLED_EVENT = MOCK_EVENTS[4]!;

export const LONG_TITLE_EVENT: EventItem = {
  ...OPEN_EVENT,
  id: "00000000-0000-4000-8200-000000000099",
  title:
    "Atelier approfondi d'architecture Front/Back, contrats OpenAPI 3.1, accessibilité WCAG 2.2 AA et design systems",
};

export const MOCK_EVENT_LIST_RESPONSE: EventListResponse = {
  data: [OPEN_EVENT, FULL_EVENT, FEW_SEATS_EVENT, OTHER_EVENT],
  meta: {
    page: 1,
    pageSize: 9,
    totalItems: 4,
    totalPages: 1,
  },
};

export const MOCK_MY_REGISTRATIONS: readonly MyRegistrationItem[] = [
  {
    id: "00000000-0000-4000-8300-000000000001",
    eventId: "00000000-0000-4000-8200-000000000001",
    status: "CONFIRMED",
    position: null,
    promotedAt: null,
    createdAt: "2026-11-18T10:00:00.000Z",
    event: {
      id: "00000000-0000-4000-8200-000000000001",
      title: "TypeScript Workshop",
      description:
        "Hands-on session: strict typing, generics and narrowing on a real codebase.",
      category: "WORKSHOP",
      location: "Hub Central, Lyon",
      startsAt: "2026-12-10T18:00:00.000Z",
      endsAt: "2026-12-10T21:00:00.000Z",
      status: "PUBLISHED",
    },
  },
  {
    id: "00000000-0000-4000-8300-000000000003",
    eventId: "00000000-0000-4000-8200-000000000003",
    status: "CONFIRMED",
    position: null,
    promotedAt: "2026-11-24T16:20:00.000Z",
    createdAt: "2026-11-19T09:15:00.000Z",
    event: {
      id: "00000000-0000-4000-8200-000000000003",
      title: "Jazz au parc",
      description: "Trio acoustique en plein air. Places limitées.",
      category: "CONCERT",
      location: "Kiosque du parc, Lyon 6e",
      startsAt: "2026-12-12T19:30:00.000Z",
      endsAt: "2026-12-12T22:30:00.000Z",
      status: "PUBLISHED",
    },
  },
  {
    id: "00000000-0000-4000-8300-000000000006",
    eventId: "00000000-0000-4000-8200-000000000002",
    status: "WAITLISTED",
    position: 3,
    promotedAt: null,
    createdAt: "2026-11-20T14:00:00.000Z",
    event: {
      id: "00000000-0000-4000-8200-000000000002",
      title: "Conférence Web & Accessibilité",
      description:
        "Une journée de talks sur le RGAA, les lecteurs d'écran et le design inclusif.",
      category: "CONFERENCE",
      location: "Centre des congrès, Lyon 6e",
      startsAt: "2026-12-15T08:00:00.000Z",
      endsAt: "2026-12-15T16:00:00.000Z",
      status: "PUBLISHED",
    },
  },
  {
    id: "00000000-0000-4000-8300-000000000010",
    eventId: "00000000-0000-4000-8200-000000000013",
    status: "CONFIRMED",
    position: null,
    promotedAt: null,
    createdAt: "2026-09-20T12:00:00.000Z",
    event: {
      id: "00000000-0000-4000-8200-000000000013",
      title: "Retour d'expérience Kubernetes",
      description: "Événement passé.",
      category: "CONFERENCE",
      location: "Centre des congrès, Lyon 6e",
      startsAt: "2026-10-02T16:30:00.000Z",
      endsAt: "2026-10-02T19:30:00.000Z",
      status: "PUBLISHED",
    },
  },
  {
    id: "00000000-0000-4000-8300-000000000009",
    eventId: "00000000-0000-4000-8200-000000000012",
    status: "CANCELLED",
    position: null,
    promotedAt: null,
    createdAt: "2026-09-01T10:00:00.000Z",
    event: {
      id: "00000000-0000-4000-8200-000000000012",
      title: "Concert d'hiver",
      description: "Annulé pour raisons techniques.",
      category: "CONCERT",
      location: "Salle des fêtes, Villeurbanne",
      startsAt: "2026-09-14T12:00:00.000Z",
      endsAt: "2026-09-14T14:00:00.000Z",
      status: "CANCELLED",
    },
  },
];

export const CONFIRMED_REGISTRATION = MOCK_MY_REGISTRATIONS[0]!;
export const PROMOTED_REGISTRATION = MOCK_MY_REGISTRATIONS[1]!;
export const WAITLISTED_REGISTRATION = MOCK_MY_REGISTRATIONS[2]!;
export const PAST_ATTENDED_REGISTRATION = MOCK_MY_REGISTRATIONS[3]!;
export const PAST_CANCELLED_REGISTRATION = MOCK_MY_REGISTRATIONS[4]!;

export const MOCK_MY_REGISTRATIONS_RESPONSE: MyRegistrationsResponse = {
  data: [...MOCK_MY_REGISTRATIONS],
};

/**
 * Événements de l'organisatrice Grace (`00000000-0000-4000-8100-000000000001`).
 * Couvre les 3 statuts (`DRAFT`, `PUBLISHED`, `CANCELLED`) et alimente fidèlement :
 * - Écran 07 · Mes événements (`Tous 8`, `Brouillons 2`, `Publiés 5`, `Annulés 1`)
 * - Écran 10 · Tableau de bord (`5 à venir`, `2 brouillons`, `74 % remplissage`, `9 en attente`)
 */
export const MOCK_ORGANIZER_EVENTS: readonly EventItem[] = [
  {
    id: "00000000-0000-4000-8200-000000000014",
    title: "Conférence Accessibilité Web",
    description: "Bonnes pratiques WCAG 2.2 AA, navigation clavier et lecteurs d'écran.",
    category: "CONFERENCE",
    location: "Amphithéâtre Ynov, Lyon 7e",
    startsAt: "2026-12-15T08:00:00.000Z",
    endsAt: "2026-12-15T12:00:00.000Z",
    capacity: 50,
    confirmedCount: 0,
    remainingSeats: 50,
    waitlistCount: 0,
    status: "DRAFT",
    organizer: {
      id: "00000000-0000-4000-8100-000000000001",
      displayName: "Grace",
    },
    createdAt: "2026-11-24T10:00:00.000Z",
    updatedAt: "2026-11-24T10:00:00.000Z",
  },
  {
    id: "00000000-0000-4000-8200-000000000001",
    title: "TypeScript Workshop",
    description:
      "Hands-on session: strict typing, generics and narrowing on a real codebase.",
    category: "WORKSHOP",
    location: "Hub Central, 12 rue de la République, Lyon",
    startsAt: "2026-12-10T18:00:00.000Z",
    endsAt: "2026-12-10T21:00:00.000Z",
    capacity: 30,
    confirmedCount: 18,
    remainingSeats: 12,
    waitlistCount: 4,
    status: "PUBLISHED",
    organizer: {
      id: "00000000-0000-4000-8100-000000000001",
      displayName: "Grace",
    },
    createdAt: "2026-11-16T09:05:00.000Z",
    updatedAt: "2026-11-16T09:05:00.000Z",
  },
  {
    id: "00000000-0000-4000-8200-000000000005",
    title: "Meetup Node.js Lyon",
    description: "Deux talks courts puis échanges autour d'un verre.",
    category: "OTHER",
    location: "Espace coworking, Lyon 7e",
    startsAt: "2026-12-18T17:30:00.000Z",
    endsAt: "2026-12-18T20:00:00.000Z",
    capacity: 50,
    confirmedCount: 5,
    remainingSeats: 45,
    waitlistCount: 0,
    status: "PUBLISHED",
    organizer: {
      id: "00000000-0000-4000-8100-000000000001",
      displayName: "Grace",
    },
    createdAt: "2026-11-16T09:05:00.000Z",
    updatedAt: "2026-11-16T09:05:00.000Z",
  },
  {
    id: "00000000-0000-4000-8200-000000000015",
    title: "Atelier Figma",
    description: "Atelier annulé.",
    category: "WORKSHOP",
    location: "Campus Ynov, Lyon",
    startsAt: "2026-09-14T12:00:00.000Z",
    endsAt: "2026-09-14T15:00:00.000Z",
    capacity: 20,
    confirmedCount: 0,
    remainingSeats: 20,
    waitlistCount: 0,
    status: "CANCELLED",
    organizer: {
      id: "00000000-0000-4000-8100-000000000001",
      displayName: "Grace",
    },
    createdAt: "2026-09-01T09:00:00.000Z",
    updatedAt: "2026-09-10T09:00:00.000Z",
  },
  {
    id: "00000000-0000-4000-8200-000000000002",
    title: "Conférence Web & Accessibilité",
    description:
      "Une journée de talks sur le RGAA, les lecteurs d'écran et le design inclusif.",
    category: "CONFERENCE",
    location: "Centre des congrès, Lyon 6e",
    startsAt: "2026-12-15T08:00:00.000Z",
    endsAt: "2026-12-15T16:00:00.000Z",
    capacity: 30,
    confirmedCount: 27,
    remainingSeats: 3,
    waitlistCount: 3,
    status: "PUBLISHED",
    organizer: {
      id: "00000000-0000-4000-8100-000000000001",
      displayName: "Grace",
    },
    createdAt: "2026-11-16T09:05:00.000Z",
    updatedAt: "2026-11-16T09:05:00.000Z",
  },
  {
    id: "00000000-0000-4000-8200-000000000016",
    title: "Hackathon",
    description: "48h de prototypage par équipe.",
    category: "OTHER",
    location: "Campus Ynov, Lyon 7e",
    startsAt: "2026-12-22T08:00:00.000Z",
    endsAt: "2026-12-23T17:00:00.000Z",
    capacity: 60,
    confirmedCount: 0,
    remainingSeats: 60,
    waitlistCount: 0,
    status: "DRAFT",
    organizer: {
      id: "00000000-0000-4000-8100-000000000001",
      displayName: "Grace",
    },
    createdAt: "2026-11-25T11:00:00.000Z",
    updatedAt: "2026-11-25T11:00:00.000Z",
  },
  {
    id: "00000000-0000-4000-8200-000000000017",
    title: "Atelier Design System",
    description: "Tokens Figma, CSS Modules et accessibilité Storybook.",
    category: "WORKSHOP",
    location: "Hub Central, Lyon",
    startsAt: "2027-01-08T13:00:00.000Z",
    endsAt: "2027-01-08T16:30:00.000Z",
    capacity: 20,
    confirmedCount: 12,
    remainingSeats: 8,
    waitlistCount: 0,
    status: "PUBLISHED",
    organizer: {
      id: "00000000-0000-4000-8100-000000000001",
      displayName: "Grace",
    },
    createdAt: "2026-11-20T09:00:00.000Z",
    updatedAt: "2026-11-20T09:00:00.000Z",
  },
  {
    id: "00000000-0000-4000-8200-000000000018",
    title: "Sommet Architecture & IA",
    description: "Plénière annuelle d'ingénierie logicielle.",
    category: "CONFERENCE",
    location: "Auditorium Part-Dieu, Lyon",
    startsAt: "2027-01-22T08:30:00.000Z",
    endsAt: "2027-01-22T17:30:00.000Z",
    capacity: 154,
    confirmedCount: 148,
    remainingSeats: 6,
    waitlistCount: 2,
    status: "PUBLISHED",
    organizer: {
      id: "00000000-0000-4000-8100-000000000001",
      displayName: "Grace",
    },
    createdAt: "2026-11-21T09:00:00.000Z",
    updatedAt: "2026-11-21T09:00:00.000Z",
  },
];

export const DRAFT_ORGANIZER_EVENT = MOCK_ORGANIZER_EVENTS[0]!;
export const PUBLISHED_ORGANIZER_EVENT = MOCK_ORGANIZER_EVENTS[1]!;
export const CANCELLED_ORGANIZER_EVENT = MOCK_ORGANIZER_EVENTS[3]!;

export const MOCK_MY_EVENTS_RESPONSE: EventListResponse = {
  data: MOCK_ORGANIZER_EVENTS.slice(0, 4),
  meta: {
    page: 1,
    pageSize: 4,
    totalItems: MOCK_ORGANIZER_EVENTS.length,
    totalPages: 2,
  },
};

export const MOCK_ALL_MY_EVENTS_RESPONSE: EventListResponse = {
  data: [...MOCK_ORGANIZER_EVENTS],
  meta: {
    page: 1,
    pageSize: 100,
    totalItems: MOCK_ORGANIZER_EVENTS.length,
    totalPages: 1,
  },
};

export const MOCK_EMPTY_ORGANIZER_EVENT: EventItem = {
  ...MOCK_ORGANIZER_EVENTS[2]!,
  confirmedCount: 0,
  remainingSeats: 50,
  waitlistCount: 0,
};

const REGISTRANT_PEOPLE: readonly [string, string, "CONFIRMED" | "WAITLISTED", string][] = [
  ["Ada Lovelace", "ada@example.com", "CONFIRMED", "2026-11-20T09:12:00.000Z"],
  ["Alan Turing", "alan@example.com", "CONFIRMED", "2026-11-20T10:40:00.000Z"],
  ["Grace Hopper", "grace@example.com", "CONFIRMED", "2026-11-21T08:05:00.000Z"],
  ["Linus Torvalds", "linus@example.com", "CONFIRMED", "2026-11-21T16:22:00.000Z"],
  ["Margaret Hamilton", "margaret@example.com", "WAITLISTED", "2026-11-22T07:03:00.000Z"],
  ["Katherine Johnson", "katherine@example.com", "WAITLISTED", "2026-11-22T13:47:00.000Z"],
  ["Barbara Liskov", "barbara@example.com", "CONFIRMED", "2026-11-22T15:10:00.000Z"],
  ["Donald Knuth", "donald@example.com", "CONFIRMED", "2026-11-22T16:31:00.000Z"],
  ["Edsger Dijkstra", "edsger@example.com", "CONFIRMED", "2026-11-22T17:02:00.000Z"],
  ["Frances Allen", "frances@example.com", "CONFIRMED", "2026-11-22T18:45:00.000Z"],
  ["Hedy Lamarr", "hedy@example.com", "CONFIRMED", "2026-11-23T08:20:00.000Z"],
  ["John von Neumann", "john@example.com", "CONFIRMED", "2026-11-23T09:14:00.000Z"],
  ["Ken Thompson", "ken@example.com", "CONFIRMED", "2026-11-23T10:05:00.000Z"],
  ["Dennis Ritchie", "dennis@example.com", "CONFIRMED", "2026-11-23T11:37:00.000Z"],
  ["Radia Perlman", "radia@example.com", "CONFIRMED", "2026-11-23T13:58:00.000Z"],
  ["Tim Berners-Lee", "tim@example.com", "CONFIRMED", "2026-11-23T15:26:00.000Z"],
  ["Annie Easley", "annie@example.com", "CONFIRMED", "2026-11-24T08:44:00.000Z"],
  ["Shafi Goldwasser", "shafi@example.com", "CONFIRMED", "2026-11-24T09:51:00.000Z"],
  ["Guido van Rossum", "guido@example.com", "CONFIRMED", "2026-11-24T11:09:00.000Z"],
  ["Brendan Eich", "brendan@example.com", "CONFIRMED", "2026-11-24T14:33:00.000Z"],
  ["Adele Goldberg", "adele@example.com", "WAITLISTED", "2026-11-24T16:18:00.000Z"],
  ["Bjarne Stroustrup", "bjarne@example.com", "WAITLISTED", "2026-11-24T17:40:00.000Z"],
];

export const MOCK_EVENT_REGISTRANTS: readonly EventRegistrant[] = (() => {
  let waitlistPosition = 0;
  return REGISTRANT_PEOPLE.map(([displayName, email, status, createdAt], index) => {
    if (status === "WAITLISTED") waitlistPosition += 1;
    const suffix = String(index + 1).padStart(12, "0");
    return {
      id: `00000000-0000-4000-8300-${suffix}`,
      userId: `00000000-0000-4000-8100-${suffix}`,
      displayName,
      email,
      status,
      position: status === "WAITLISTED" ? waitlistPosition : null,
      createdAt,
    };
  });
})();

export const MOCK_EVENT_REGISTRANTS_RESPONSE: EventRegistrantsResponse = {
  data: MOCK_EVENT_REGISTRANTS.slice(0, 6),
  meta: {
    page: 1,
    pageSize: 6,
    totalItems: MOCK_EVENT_REGISTRANTS.length,
    totalPages: Math.ceil(MOCK_EVENT_REGISTRANTS.length / 6),
  },
};

export const MOCK_ORGANIZER_DASHBOARD_RESPONSE: OrganizerDashboardResponse = {
  data: {
    metrics: {
      upcomingPublishedCount: 5,
      upcomingThisMonthCount: 3,
      draftsCount: 2,
      totalConfirmedCount: 210,
      totalCapacity: 284,
      averageFillPercent: 74,
      totalWaitlistCount: 9,
      waitlistEventsCount: 3,
    },
    upcomingEvents: [
      MOCK_ORGANIZER_EVENTS[1]!,
      MOCK_ORGANIZER_EVENTS[4]!,
      MOCK_ORGANIZER_EVENTS[2]!,
      MOCK_ORGANIZER_EVENTS[6]!,
    ],
    drafts: [MOCK_ORGANIZER_EVENTS[0]!, MOCK_ORGANIZER_EVENTS[5]!],
    highlights: {
      almostFullEvent: MOCK_ORGANIZER_EVENTS[7]!,
      topWaitlistedEvent: MOCK_ORGANIZER_EVENTS[1]!,
    },
  },
};

export const MOCK_EMPTY_ORGANIZER_DASHBOARD_RESPONSE: OrganizerDashboardResponse = {
  data: {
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
  },
};
