import type { EventCategory, EventStatus, RegistrationStatus } from "../../../generated/prisma/enums.js";

export interface RegistrationRecord {
  id: string;
  eventId: string;
  userId: string;
  status: RegistrationStatus;
  position: number | null;
  promotedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface MyRegistrationEventSummary {
  id: string;
  title: string;
  description: string;
  category: EventCategory;
  location: string;
  startsAt: Date;
  endsAt: Date;
  status: EventStatus;
}

export interface MyRegistrationDetails {
  id: string;
  eventId: string;
  status: RegistrationStatus;
  position: number | null;
  promotedAt: Date | null;
  createdAt: Date;
  event: MyRegistrationEventSummary;
}

export type MyRegistrationsTimeframe = "upcoming" | "past" | "all";

export interface MyRegistrationsCriteria {
  userId: string;
  statuses: readonly RegistrationStatus[] | undefined;
  timeframe: MyRegistrationsTimeframe;
  now: Date;
  offset: number;
  limit: number;
}

export interface MyRegistrationsPage {
  items: MyRegistrationDetails[];
  total: number;
}

/** Snapshot of an `events` row locked with `SELECT ... FOR UPDATE` inside a transaction. */
export interface LockedEventSnapshot {
  id: string;
  status: EventStatus;
  startsAt: Date;
  endsAt: Date;
  capacity: number;
  organizerId: string;
}

/** Lightweight event metadata needed to authorize organizer access on event registrations. */
export interface EventOwnershipSummary {
  id: string;
  title: string;
  status: EventStatus;
  organizerId: string;
}

export interface EventRegistrantDetails {
  id: string;
  userId: string;
  displayName: string;
  email: string;
  status: RegistrationStatus;
  position: number | null;
  createdAt: Date;
}

export interface EventRegistrationsCriteria {
  eventId: string;
  statuses: readonly RegistrationStatus[];
  offset: number;
  limit: number;
}

export interface EventRegistrationsPage {
  items: EventRegistrantDetails[];
  total: number;
}
