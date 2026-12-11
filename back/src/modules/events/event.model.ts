import type { EventCategory, EventStatus } from "../../../generated/prisma/enums.js";

export interface OrganizerSummary {
  id: string;
  displayName: string;
}

/** An event as read by the application, with its computed `confirmedCount` and `waitlistCount`. */
export interface EventDetails {
  id: string;
  title: string;
  description: string;
  category: EventCategory;
  location: string;
  startsAt: Date;
  endsAt: Date;
  capacity: number;
  confirmedCount: number;
  waitlistCount: number;
  status: EventStatus;
  organizer: OrganizerSummary;
  createdAt: Date;
  updatedAt: Date;
}

export type EventSortField = "startsAt" | "createdAt" | "title";

export interface EventSort {
  field: EventSortField;
  direction: "asc" | "desc";
}

export interface PublishedEventsCriteria {
  from: Date;
  to: Date | undefined;
  categories: readonly EventCategory[] | undefined;
  search: string | undefined;
  sort: EventSort;
  offset: number;
  limit: number;
}

export interface EventPage {
  items: EventDetails[];
  total: number;
}

/** Fields an organizer provides to create an event (E4). Status and organizer are set by the server. */
export interface NewEventInput {
  title: string;
  description: string;
  category: EventCategory;
  location: string;
  startsAt: Date;
  endsAt: Date;
  capacity: number;
}

/** Fields an organizer changes on an existing event (E5). An absent field is left unchanged. */
export type EventChanges = Partial<NewEventInput>;

export interface NewEventData extends NewEventInput {
  organizerId: string;
  status: EventStatus;
}

export interface OrganizerEventsCriteria {
  organizerId: string;
  statuses: readonly EventStatus[] | undefined;
  sort: EventSort;
  offset: number;
  limit: number;
}

export interface OrganizerDashboardMetrics {
  upcomingPublishedCount: number;
  upcomingThisMonthCount: number;
  draftsCount: number;
  totalConfirmedCount: number;
  totalCapacity: number;
  averageFillPercent: number | null;
  totalWaitlistCount: number;
  waitlistEventsCount: number;
}

export interface OrganizerDashboardHighlights {
  almostFullEvent: EventDetails | null;
  topWaitlistedEvent: EventDetails | null;
}

export interface OrganizerDashboard {
  metrics: OrganizerDashboardMetrics;
  upcomingEvents: EventDetails[];
  drafts: EventDetails[];
  highlights: OrganizerDashboardHighlights;
}
