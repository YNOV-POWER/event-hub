import type { EventCategory, EventStatus, RegistrationStatus } from "../../../generated/prisma/enums.js";
import type {
  EventRegistrantDetails,
  MyRegistrationDetails,
  RegistrationRecord,
} from "./registration.model.js";

/** Serialized `Registration` resource. Dates are ISO 8601 UTC strings. */
export interface RegistrationResponse {
  id: string;
  eventId: string;
  userId: string;
  status: RegistrationStatus;
  position: number | null;
  createdAt: string;
}

export interface MyRegistrationItemResponse {
  id: string;
  eventId: string;
  status: RegistrationStatus;
  position: number | null;
  promotedAt: string | null;
  createdAt: string;
  event: {
    id: string;
    title: string;
    description: string;
    category: EventCategory;
    location: string;
    startsAt: string;
    endsAt: string;
    status: EventStatus;
  };
}

export interface EventRegistrantResponse {
  id: string;
  userId: string;
  displayName: string;
  email: string;
  status: RegistrationStatus;
  position: number | null;
  createdAt: string;
}

export function toRegistrationResponse(registration: RegistrationRecord): RegistrationResponse {
  return {
    id: registration.id,
    eventId: registration.eventId,
    userId: registration.userId,
    status: registration.status,
    position: registration.position,
    createdAt: registration.createdAt.toISOString(),
  };
}

export function toMyRegistrationItemResponse(item: MyRegistrationDetails): MyRegistrationItemResponse {
  return {
    id: item.id,
    eventId: item.eventId,
    status: item.status,
    position: item.position,
    promotedAt: item.promotedAt === null ? null : item.promotedAt.toISOString(),
    createdAt: item.createdAt.toISOString(),
    event: {
      id: item.event.id,
      title: item.event.title,
      description: item.event.description,
      category: item.event.category,
      location: item.event.location,
      startsAt: item.event.startsAt.toISOString(),
      endsAt: item.event.endsAt.toISOString(),
      status: item.event.status,
    },
  };
}

export function toEventRegistrantResponse(item: EventRegistrantDetails): EventRegistrantResponse {
  return {
    id: item.id,
    userId: item.userId,
    displayName: item.displayName,
    email: item.email,
    status: item.status,
    position: item.position,
    createdAt: item.createdAt.toISOString(),
  };
}
