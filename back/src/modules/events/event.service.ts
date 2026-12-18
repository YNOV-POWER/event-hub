import { EventStatus } from "../../../generated/prisma/enums.js";
import type { EventCategory } from "../../../generated/prisma/enums.js";
import {
  CapacityBelowConfirmedError,
  EventNotEditableError,
  ForbiddenError,
  InvalidStateTransitionError,
  NotFoundError,
  ValidationError,
} from "../../errors/app-error.js";
import type { FieldError } from "../../errors/app-error.js";
import { ConsoleEventChangeNotifier } from "./event-change.notifier.js";
import type { EventChangeNotifier, EventScheduleOrLocationDiff } from "./event-change.notifier.js";
import type {
  EventChanges,
  EventDetails,
  EventPage,
  EventSort,
  NewEventInput,
  OrganizerDashboard,
} from "./event.model.js";
import type { EventRepository } from "./event.repository.js";

export interface ListPublishedEventsParams {
  page: number;
  pageSize: number;
  from: Date | undefined;
  to: Date | undefined;
  categories: readonly EventCategory[] | undefined;
  search: string | undefined;
  sort: EventSort;
}

export interface ListOrganizerEventsParams {
  page: number;
  pageSize: number;
  statuses: readonly EventStatus[] | undefined;
  sort: EventSort;
}

export interface PaginatedEvents {
  items: EventDetails[];
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
}

function toPaginated({ items, total }: EventPage, page: number, pageSize: number): PaginatedEvents {
  return { items, page, pageSize, totalItems: total, totalPages: Math.ceil(total / pageSize) };
}

export class EventService {
  constructor(
    private readonly events: EventRepository,
    private readonly now: () => Date = () => new Date(),
    private readonly notifier: EventChangeNotifier = new ConsoleEventChangeNotifier(),
  ) {}

  /** Public catalogue: PUBLISHED events starting from `from` (defaults to now). */
  async listPublished(params: ListPublishedEventsParams): Promise<PaginatedEvents> {
    const page = await this.events.findPublished({
      from: params.from ?? this.now(),
      to: params.to,
      categories: params.categories,
      search: params.search,
      sort: params.sort,
      offset: (params.page - 1) * params.pageSize,
      limit: params.pageSize,
    });
    return toPaginated(page, params.page, params.pageSize);
  }

  /** "My events" (E3): every status, past events included, no implicit date filter. */
  async listByOrganizer(organizerId: string, params: ListOrganizerEventsParams): Promise<PaginatedEvents> {
    const page = await this.events.findByOrganizer({
      organizerId,
      statuses: params.statuses,
      sort: params.sort,
      offset: (params.page - 1) * params.pageSize,
      limit: params.pageSize,
    });
    return toPaginated(page, params.page, params.pageSize);
  }

  /**
   * Aggregated organizer dashboard (`GET /api/me/dashboard`, US27 / SCRUM-70).
   * Computes all KPIs server-side across all of the organizer's active events (not capped at 100 rows).
   */
  async getOrganizerDashboard(organizerId: string): Promise<OrganizerDashboard> {
    const currentTime = this.now();
    const events = await this.events.findDashboardEvents(organizerId, currentTime);

    const currentYear = currentTime.getUTCFullYear();
    const currentMonth = currentTime.getUTCMonth();

    const drafts: EventDetails[] = [];
    const upcomingPublished: EventDetails[] = [];

    for (const event of events) {
      if (event.status === EventStatus.DRAFT) {
        drafts.push(event);
      } else if (event.status === EventStatus.PUBLISHED && event.endsAt >= currentTime) {
        upcomingPublished.push(event);
      }
    }

    upcomingPublished.sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime() || a.id.localeCompare(b.id));
    drafts.sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime() || a.id.localeCompare(b.id));

    let upcomingThisMonthCount = 0;
    let totalConfirmedCount = 0;
    let totalCapacity = 0;
    let totalWaitlistCount = 0;
    let waitlistEventsCount = 0;
    let almostFullEvent: EventDetails | null = null;
    let highestFillRatio = -1;
    let topWaitlistedEvent: EventDetails | null = null;

    for (const event of upcomingPublished) {
      if (
        event.startsAt.getUTCFullYear() === currentYear &&
        event.startsAt.getUTCMonth() === currentMonth
      ) {
        upcomingThisMonthCount += 1;
      }

      totalConfirmedCount += event.confirmedCount;
      totalCapacity += event.capacity;

      if (event.waitlistCount > 0) {
        totalWaitlistCount += event.waitlistCount;
        waitlistEventsCount += 1;
        if (topWaitlistedEvent === null || event.waitlistCount > topWaitlistedEvent.waitlistCount) {
          topWaitlistedEvent = event;
        }
      }

      const remainingSeats = Math.max(0, event.capacity - event.confirmedCount);
      const ratio = event.capacity > 0 ? event.confirmedCount / event.capacity : 0;
      if ((ratio >= 0.8 || remainingSeats <= 5) && ratio > highestFillRatio) {
        highestFillRatio = ratio;
        almostFullEvent = event;
      }
    }

    const averageFillPercent =
      totalCapacity > 0 ? Math.round((totalConfirmedCount / totalCapacity) * 100) : null;

    return {
      metrics: {
        upcomingPublishedCount: upcomingPublished.length,
        upcomingThisMonthCount,
        draftsCount: drafts.length,
        totalConfirmedCount,
        totalCapacity,
        averageFillPercent,
        totalWaitlistCount,
        waitlistEventsCount,
      },
      upcomingEvents: upcomingPublished.slice(0, 4),
      drafts,
      highlights: {
        almostFullEvent,
        topWaitlistedEvent,
      },
    };
  }

  /** E4: an event is always created as a DRAFT owned by the caller, and must start in the future. */
  async createDraft(organizerId: string, input: NewEventInput): Promise<EventDetails> {
    if (input.startsAt <= this.now()) {
      throw new ValidationError([
        { field: "startsAt", code: "PAST_DATE", message: "startsAt must be in the future." },
      ]);
    }
    return this.events.create({ ...input, organizerId, status: EventStatus.DRAFT });
  }

  /**
   * E5. Checked in this order, on the event read under a row lock: ownership (someone else's DRAFT is a 404 so its
   * existence is not revealed, any other status a 403), status (CANCELLED: 409), dates, then capacity (R6: 409).
   * When a PUBLISHED event's date or location actually changes, notifies active registrants (US18).
   */
  async update(id: string, editorId: string, changes: EventChanges): Promise<EventDetails> {
    let before: EventDetails | null = null;
    const event = await this.events.update(id, (current) => {
      this.assertOrganizer(current, editorId, "Only the organizer of this event can edit it.");
      if (current.status === EventStatus.CANCELLED) {
        throw new EventNotEditableError();
      }
      this.checkSchedule(current, changes);
      if (changes.capacity !== undefined && changes.capacity < current.confirmedCount) {
        throw new CapacityBelowConfirmedError(current.confirmedCount);
      }
      before = current;
      return changes;
    });
    if (event === null) {
      throw new NotFoundError("Event not found.");
    }

    if (before !== null && event.status === EventStatus.PUBLISHED) {
      const diff = computeScheduleOrLocationDiff(before, event);
      if (diff !== null) {
        const recipients = await this.events.findActiveNotificationRecipients(event.id);
        if (recipients.length > 0) {
          await this.notifier.notifyEventChanged({
            eventId: event.id,
            eventTitle: event.title,
            changedAt: this.now(),
            changes: diff,
            recipients,
          });
        }
      }
    }

    return event;
  }

  async publish(id: string, organizerId: string): Promise<EventDetails> {
    return this.changeStatus(id, (current) => {
      this.assertOrganizer(current, organizerId, "Only the organizer of this event can publish it.");
      if (current.status !== EventStatus.DRAFT) {
        throw new InvalidStateTransitionError(`Only a DRAFT event can be published, this one is ${current.status}.`);
      }
      this.checkPublishable(current);
      return EventStatus.PUBLISHED;
    });
  }

  async cancel(id: string, organizerId: string): Promise<EventDetails> {
    return this.changeStatus(id, (current) => {
      this.assertOrganizer(current, organizerId, "Only the organizer of this event can cancel it.");
      return EventStatus.CANCELLED;
    });
  }

  /**
   * US26 (SCRUM-68): duplicates any event owned by the organizer (DRAFT, PUBLISHED or CANCELLED)
   * into a fresh DRAFT copy with zero registrations.
   */
  async duplicate(id: string, organizerId: string): Promise<EventDetails> {
    const source = await this.events.findById(id);
    if (source === null) {
      throw new NotFoundError("Event not found.");
    }
    this.assertOrganizer(source, organizerId, "Only the organizer of this event can duplicate it.");

    return this.events.create({
      title: formatDuplicateTitle(source.title),
      description: source.description,
      category: source.category,
      location: source.location,
      startsAt: source.startsAt,
      endsAt: source.endsAt,
      capacity: source.capacity,
      organizerId,
      status: EventStatus.DRAFT,
    });
  }

  private async changeStatus(id: string, decide: (current: EventDetails) => EventStatus): Promise<EventDetails> {
    const event = await this.events.changeStatus(id, decide);
    if (event === null) {
      throw new NotFoundError("Event not found.");
    }
    return event;
  }

  private assertOrganizer(event: EventDetails, callerId: string, forbiddenMessage: string): void {
    if (event.organizer.id === callerId) {
      return;
    }
    if (event.status === EventStatus.DRAFT) {
      throw new NotFoundError("Event not found.");
    }
    throw new ForbiddenError(forbiddenMessage);
  }

  private checkPublishable(event: EventDetails): void {
    const errors: FieldError[] = [];
    if (event.startsAt <= this.now()) {
      errors.push({ field: "startsAt", code: "PAST_DATE", message: "startsAt must be in the future." });
    }
    if (event.location.trim() === "") {
      errors.push({ field: "location", code: "MIN_LENGTH", message: "location must not be empty." });
    }
    if (errors.length > 0) {
      throw new ValidationError(errors);
    }
  }

  /**
   * A new startsAt must be in the future (resending the stored value is allowed, so a past event stays editable),
   * and endsAt must stay after startsAt once the changes are applied.
   */
  private checkSchedule(current: EventDetails, changes: EventChanges): void {
    const errors: FieldError[] = [];
    if (
      changes.startsAt !== undefined &&
      changes.startsAt.getTime() !== current.startsAt.getTime() &&
      changes.startsAt <= this.now()
    ) {
      errors.push({ field: "startsAt", code: "PAST_DATE", message: "startsAt must be in the future." });
    }
    const startsAt = changes.startsAt ?? current.startsAt;
    const endsAt = changes.endsAt ?? current.endsAt;
    if ((changes.startsAt !== undefined || changes.endsAt !== undefined) && endsAt <= startsAt) {
      errors.push(
        changes.endsAt === undefined
          ? { field: "startsAt", code: "INVALID_RANGE", message: "startsAt must be before endsAt." }
          : { field: "endsAt", code: "INVALID_RANGE", message: "endsAt must be after startsAt." },
      );
    }
    if (errors.length > 0) {
      throw new ValidationError(errors);
    }
  }

  /**
   * A DRAFT event is only visible to its organizer; anyone else gets a 404 so its existence is not revealed.
   * PUBLISHED and CANCELLED events are visible to everyone.
   */
  async getVisibleById(id: string, viewerId: string | null): Promise<EventDetails> {
    const event = await this.events.findById(id);
    if (event === null || (event.status === EventStatus.DRAFT && event.organizer.id !== viewerId)) {
      throw new NotFoundError("Event not found.");
    }
    return event;
  }
}

const DUPLICATE_SUFFIX = " (copie)";
const MAX_TITLE_LENGTH = 120;

function formatDuplicateTitle(title: string): string {
  const maxPrefixLength = MAX_TITLE_LENGTH - DUPLICATE_SUFFIX.length;
  const prefix = title.length > maxPrefixLength ? title.slice(0, maxPrefixLength).trimEnd() : title;
  return `${prefix}${DUPLICATE_SUFFIX}`;
}

function computeScheduleOrLocationDiff(
  before: EventDetails,
  after: EventDetails,
): EventScheduleOrLocationDiff | null {
  const startsAtChanged = before.startsAt.getTime() !== after.startsAt.getTime();
  const endsAtChanged = before.endsAt.getTime() !== after.endsAt.getTime();
  const locationChanged = before.location !== after.location;

  if (!startsAtChanged && !endsAtChanged && !locationChanged) {
    return null;
  }

  return {
    ...(startsAtChanged ? { startsAt: { previous: before.startsAt, current: after.startsAt } } : {}),
    ...(endsAtChanged ? { endsAt: { previous: before.endsAt, current: after.endsAt } } : {}),
    ...(locationChanged ? { location: { previous: before.location, current: after.location } } : {}),
  };
}
