import { EventStatus, RegistrationStatus } from "../../../generated/prisma/enums.js";
import {
  AlreadyRegisteredError,
  ForbiddenError,
  NotFoundError,
  RegistrationClosedError,
} from "../../errors/app-error.js";
import { formatEventRegistrantsCsv, toCsvFilenameSlug } from "./registration.csv.js";
import type {
  EventOwnershipSummary,
  EventRegistrantDetails,
  MyRegistrationDetails,
  RegistrationRecord,
} from "./registration.model.js";
import type {
  ExportEventRegistrationsParams,
  ListEventRegistrationsParams,
  ListMyRegistrationsParams,
} from "./registration.query.js";
import type { RegistrationRepository } from "./registration.repository.js";

export interface PaginatedMyRegistrations {
  items: MyRegistrationDetails[];
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
}

export interface PaginatedEventRegistrants {
  items: EventRegistrantDetails[];
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
}

export interface EventRegistrantsCsvExport {
  filename: string;
  csv: string;
}

export class RegistrationService {
  constructor(
    private readonly registrations: RegistrationRepository,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /**
   * Registers an authenticated user to an event while holding an exclusive row lock on the event,
   * guaranteeing that `confirmedCount` never exceeds `capacity` under concurrency.
   */
  async registerToEvent(eventId: string, userId: string): Promise<RegistrationRecord> {
    return this.registrations.withLockedEvent(eventId, async (event, tx) => {
      if (event === null) {
        throw new NotFoundError("Event not found.");
      }

      // A DRAFT belonging to another organizer is hidden as 404, not 422, so its existence is not revealed.
      if (event.status === EventStatus.DRAFT && event.organizerId !== userId) {
        throw new NotFoundError("Event not found.");
      }

      // An organizer cannot register as a participant for their own event.
      if (event.organizerId === userId) {
        throw new ForbiddenError("Organizers cannot register for their own events.");
      }

      const currentTime = this.now();

      // Event must be PUBLISHED and not yet started or ended.
      if (
        event.status !== EventStatus.PUBLISHED ||
        event.startsAt <= currentTime ||
        event.endsAt <= currentTime
      ) {
        throw new RegistrationClosedError();
      }

      const existing = await tx.findByUser(userId);
      if (existing !== null && existing.status !== RegistrationStatus.CANCELLED) {
        throw new AlreadyRegisteredError();
      }

      // Atomic capacity check while holding `SELECT ... FOR UPDATE` on the event row.
      // When full, enqueue the participant in FIFO order on the waiting list (US20).
      const confirmedCount = await tx.countConfirmed();
      if (confirmedCount >= event.capacity) {
        const position = await tx.nextWaitlistPosition();
        if (existing !== null) {
          return tx.reactivateAsWaitlisted(existing.id, position, currentTime);
        }
        return tx.createWaitlisted(userId, position, currentTime);
      }

      if (existing !== null) {
        return tx.reactivateAsConfirmed(existing.id, currentTime);
      }

      return tx.createConfirmed(userId, currentTime);
    });
  }

  /**
   * Cancels the caller's registration idempotently and frees the seat atomically.
   * When a CONFIRMED participant cancels on an open PUBLISHED event, promotes the first WAITLISTED
   * participant in FIFO order inside the same transaction (US21) and keeps waitlist positions contiguous.
   */
  async cancelMyRegistration(eventId: string, userId: string): Promise<void> {
    await this.registrations.withLockedEvent(eventId, async (event, tx) => {
      if (event === null || (event.status === EventStatus.DRAFT && event.organizerId !== userId)) {
        throw new NotFoundError("Event not found.");
      }

      const existing = await tx.findByUser(userId);
      if (existing === null || existing.status === RegistrationStatus.CANCELLED) {
        return;
      }

      const wasConfirmed = existing.status === RegistrationStatus.CONFIRMED;
      const removedPosition = existing.position;

      await tx.cancel(existing.id);

      if (wasConfirmed) {
        const currentTime = this.now();
        const isOpenForPromotion =
          event.status === EventStatus.PUBLISHED &&
          event.startsAt > currentTime &&
          event.endsAt > currentTime;

        if (isOpenForPromotion && (await tx.countConfirmed()) < event.capacity) {
          const next = await tx.findNextWaitlisted();
          if (next !== null) {
            const promotedPosition = next.position;
            await tx.promoteToConfirmed(next.id, currentTime);
            if (promotedPosition !== null) {
              await tx.shiftWaitlistAfter(promotedPosition);
            }
          }
        }
        return;
      }

      if (removedPosition !== null) {
        await tx.shiftWaitlistAfter(removedPosition);
      }
    });
  }

  /**
   * Paginated list of the authenticated user's registrations (upcoming and past).
   */
  async listMyRegistrations(
    userId: string,
    params: ListMyRegistrationsParams,
  ): Promise<PaginatedMyRegistrations> {
    const { items, total } = await this.registrations.findByUser({
      userId,
      statuses: params.statuses,
      timeframe: params.timeframe,
      now: this.now(),
      offset: (params.page - 1) * params.pageSize,
      limit: params.pageSize,
    });

    return {
      items,
      page: params.page,
      pageSize: params.pageSize,
      totalItems: total,
      totalPages: Math.ceil(total / params.pageSize),
    };
  }

  /**
   * Paginated list of an event's registrants, restricted strictly to the owning organizer.
   */
  async listEventRegistrations(
    eventId: string,
    organizerId: string,
    params: ListEventRegistrationsParams,
  ): Promise<PaginatedEventRegistrants> {
    await this.requireOwnedEvent(eventId, organizerId);

    const { items, total } = await this.registrations.findByEvent({
      eventId,
      statuses: params.statuses,
      offset: (params.page - 1) * params.pageSize,
      limit: params.pageSize,
    });

    return {
      items,
      page: params.page,
      pageSize: params.pageSize,
      totalItems: total,
      totalPages: Math.ceil(total / params.pageSize),
    };
  }

  /**
   * Exports all matching registrants of an event as a formula-injection-safe UTF-8 CSV file,
   * restricted strictly to the owning organizer.
   */
  async exportEventRegistrationsCsv(
    eventId: string,
    organizerId: string,
    params: ExportEventRegistrationsParams,
  ): Promise<EventRegistrantsCsvExport> {
    const event = await this.requireOwnedEvent(eventId, organizerId);
    const items = await this.registrations.findAllByEvent(event.id, params.statuses);
    return {
      filename: `registrations-${toCsvFilenameSlug(event.title)}.csv`,
      csv: formatEventRegistrantsCsv(items),
    };
  }

  private async requireOwnedEvent(
    eventId: string,
    organizerId: string,
  ): Promise<EventOwnershipSummary> {
    const event = await this.registrations.findEventOwnership(eventId);
    if (event === null) {
      throw new NotFoundError("Event not found.");
    }
    if (event.organizerId !== organizerId) {
      if (event.status === EventStatus.DRAFT) {
        throw new NotFoundError("Event not found.");
      }
      throw new ForbiddenError("Only the organizer of this event can access its registrations.");
    }
    return event;
  }
}
