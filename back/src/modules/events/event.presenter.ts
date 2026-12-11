import type { EventCategory, EventStatus } from "../../../generated/prisma/enums.js";
import type { EventDetails, OrganizerDashboard, OrganizerSummary } from "./event.model.js";

/** `Event` resource as defined by the API contract (§1.2). Dates are ISO 8601 UTC strings. */
export interface EventResponse {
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
  organizer: OrganizerSummary;
  createdAt: string;
  updatedAt: string;
}

export interface OrganizerDashboardResponse {
  metrics: {
    upcomingPublishedCount: number;
    upcomingThisMonthCount: number;
    draftsCount: number;
    totalConfirmedCount: number;
    totalCapacity: number;
    averageFillPercent: number | null;
    totalWaitlistCount: number;
    waitlistEventsCount: number;
  };
  upcomingEvents: EventResponse[];
  drafts: EventResponse[];
  highlights: {
    almostFullEvent: EventResponse | null;
    topWaitlistedEvent: EventResponse | null;
  };
}

export function toEventResponse(event: EventDetails): EventResponse {
  return {
    id: event.id,
    title: event.title,
    description: event.description,
    category: event.category,
    location: event.location,
    startsAt: event.startsAt.toISOString(),
    endsAt: event.endsAt.toISOString(),
    capacity: event.capacity,
    confirmedCount: event.confirmedCount,
    remainingSeats: event.capacity - event.confirmedCount,
    waitlistCount: event.waitlistCount,
    status: event.status,
    organizer: { id: event.organizer.id, displayName: event.organizer.displayName },
    createdAt: event.createdAt.toISOString(),
    updatedAt: event.updatedAt.toISOString(),
  };
}

export function toOrganizerDashboardResponse(dashboard: OrganizerDashboard): OrganizerDashboardResponse {
  return {
    metrics: { ...dashboard.metrics },
    upcomingEvents: dashboard.upcomingEvents.map(toEventResponse),
    drafts: dashboard.drafts.map(toEventResponse),
    highlights: {
      almostFullEvent:
        dashboard.highlights.almostFullEvent === null
          ? null
          : toEventResponse(dashboard.highlights.almostFullEvent),
      topWaitlistedEvent:
        dashboard.highlights.topWaitlistedEvent === null
          ? null
          : toEventResponse(dashboard.highlights.topWaitlistedEvent),
    },
  };
}
