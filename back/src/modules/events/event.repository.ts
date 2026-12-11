import { EventStatus, RegistrationStatus } from "../../../generated/prisma/enums.js";
import { Prisma } from "../../../generated/prisma/client.js";
import type { PrismaClient } from "../../../generated/prisma/client.js";
import { UnauthenticatedError } from "../../errors/app-error.js";
import type {
  EventChanges,
  EventDetails,
  EventPage,
  EventSort,
  EventSortField,
  NewEventData,
  OrganizerEventsCriteria,
  PublishedEventsCriteria,
} from "./event.model.js";
import type { EventNotificationRecipient } from "./event-change.notifier.js";
import { isUuid } from "../../lib/uuid.js";

export interface EventRepository {
  findPublished(criteria: PublishedEventsCriteria): Promise<EventPage>;
  findByOrganizer(criteria: OrganizerEventsCriteria): Promise<EventPage>;
  findDashboardEvents(organizerId: string, now: Date): Promise<EventDetails[]>;
  findById(id: string): Promise<EventDetails | null>;
  create(data: NewEventData): Promise<EventDetails>;
  /**
   * Reads the event under a row lock (`SELECT … FOR UPDATE`) and writes the changes `decide` returns in the same
   * transaction, so its status and confirmedCount cannot change in between (R6). `decide` throws to abort, and then
   * nothing is written. Returns null when the event does not exist.
   */
  update(id: string, decide: (current: EventDetails) => EventChanges): Promise<EventDetails | null>;
  changeStatus(id: string, decide: (current: EventDetails) => EventStatus): Promise<EventDetails | null>;
  findActiveNotificationRecipients(eventId: string): Promise<EventNotificationRecipient[]>;
}

const eventDetailsInclude = {
  organizer: { select: { id: true, displayName: true } },
  _count: {
    select: { registrations: { where: { status: RegistrationStatus.CONFIRMED } } },
  },
} satisfies Prisma.EventInclude;

type EventDetailsRecord = Prisma.EventGetPayload<{ include: typeof eventDetailsInclude }>;

const ORDER_BY: Record<EventSortField, (direction: Prisma.SortOrder) => Prisma.EventOrderByWithRelationInput> = {
  startsAt: (direction) => ({ startsAt: direction }),
  createdAt: (direction) => ({ createdAt: direction }),
  title: (direction) => ({ title: direction }),
};

/** Deterministic tie-breaker on id keeps offset pagination stable (contract §4.3). */
function orderBy(sort: EventSort): Prisma.EventOrderByWithRelationInput[] {
  return [ORDER_BY[sort.field](sort.direction), { id: "asc" }];
}

function toEventDetails(record: EventDetailsRecord, waitlistCount = 0): EventDetails {
  return {
    id: record.id,
    title: record.title,
    description: record.description,
    category: record.category,
    location: record.location,
    startsAt: record.startsAt,
    endsAt: record.endsAt,
    capacity: record.capacity,
    confirmedCount: record._count.registrations,
    waitlistCount,
    status: record.status,
    organizer: record.organizer,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

type RegistrationReader = Pick<PrismaClient, "registration">;

async function loadWaitlistCounts(
  client: RegistrationReader,
  eventIds: readonly string[],
): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  if (eventIds.length === 0) {
    return counts;
  }
  const rows = await client.registration.groupBy({
    by: ["eventId"],
    where: {
      eventId: { in: [...eventIds] },
      status: RegistrationStatus.WAITLISTED,
    },
    _count: { _all: true },
  });
  for (const row of rows) {
    counts.set(row.eventId, row._count._all);
  }
  return counts;
}

function buildPublishedWhere(criteria: PublishedEventsCriteria): Prisma.EventWhereInput {
  const where: Prisma.EventWhereInput = {
    status: EventStatus.PUBLISHED,
    startsAt: criteria.to === undefined ? { gte: criteria.from } : { gte: criteria.from, lte: criteria.to },
  };
  if (criteria.categories !== undefined) {
    where.category = { in: [...criteria.categories] };
  }
  if (criteria.search !== undefined) {
    // Prisma passes `contains` to ILIKE as is: escape the wildcards so `%` and `_` are matched literally.
    const pattern = criteria.search.replace(/[\\%_]/g, (character) => `\\${character}`);
    const contains = { contains: pattern, mode: "insensitive" } satisfies Prisma.StringFilter;
    where.OR = [{ title: contains }, { description: contains }, { location: contains }];
  }
  return where;
}

export class PrismaEventRepository implements EventRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async findPublished(criteria: PublishedEventsCriteria): Promise<EventPage> {
    const where = buildPublishedWhere(criteria);
    const [total, records] = await this.prisma.$transaction([
      this.prisma.event.count({ where }),
      this.prisma.event.findMany({
        where,
        include: eventDetailsInclude,
        orderBy: orderBy(criteria.sort),
        skip: criteria.offset,
        take: criteria.limit,
      }),
    ]);
    const waitlistCounts = await loadWaitlistCounts(
      this.prisma,
      records.map((r) => r.id),
    );
    return {
      items: records.map((record) => toEventDetails(record, waitlistCounts.get(record.id) ?? 0)),
      total,
    };
  }

  /** Every event of the organizer, past ones included, optionally restricted to some statuses (E3). */
  async findByOrganizer(criteria: OrganizerEventsCriteria): Promise<EventPage> {
    const where: Prisma.EventWhereInput = { organizerId: criteria.organizerId };
    if (criteria.statuses !== undefined) {
      where.status = { in: [...criteria.statuses] };
    }
    const [total, records] = await this.prisma.$transaction([
      this.prisma.event.count({ where }),
      this.prisma.event.findMany({
        where,
        include: eventDetailsInclude,
        orderBy: orderBy(criteria.sort),
        skip: criteria.offset,
        take: criteria.limit,
      }),
    ]);
    const waitlistCounts = await loadWaitlistCounts(
      this.prisma,
      records.map((r) => r.id),
    );
    return {
      items: records.map((record) => toEventDetails(record, waitlistCounts.get(record.id) ?? 0)),
      total,
    };
  }

  /**
   * Loads only the organizer's active dashboard scope (`DRAFT` or upcoming `PUBLISHED` events)
   * alongside their waitlisted counts in one consistent transaction (US27 / SCRUM-70).
   */
  async findDashboardEvents(organizerId: string, now: Date): Promise<EventDetails[]> {
    return this.prisma.$transaction(async (tx) => {
      const records = await tx.event.findMany({
        where: {
          organizerId,
          OR: [
            { status: EventStatus.DRAFT },
            { status: EventStatus.PUBLISHED, endsAt: { gte: now } },
          ],
        },
        include: eventDetailsInclude,
        orderBy: [{ startsAt: "asc" }, { id: "asc" }],
      });
      const waitlistCounts = await loadWaitlistCounts(
        tx,
        records.map((r) => r.id),
      );
      return records.map((record) => toEventDetails(record, waitlistCounts.get(record.id) ?? 0));
    });
  }

  async create(data: NewEventData): Promise<EventDetails> {
    try {
      const record = await this.prisma.event.create({ data, include: eventDetailsInclude });
      return toEventDetails(record);
    } catch (error) {
      // `organizer_id` is the only foreign key of `events`: P2003 means the organizer of a still valid token no
      // longer exists (account deleted, database reset). Same answer as `GET /me`: 401, not a 500.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2003") {
        throw new UnauthenticatedError();
      }
      throw error;
    }
  }

  async update(id: string, decide: (current: EventDetails) => EventChanges): Promise<EventDetails | null> {
    if (!isUuid(id)) {
      return null;
    }
    return this.prisma.$transaction(async (tx) => {
      // Same lock as `withLockedEvent` (registrations): a registration and a capacity change are serialized (R6).
      const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM events WHERE id = ${id}::uuid FOR UPDATE`;
      if (locked.length === 0) {
        return null;
      }
      const waitlistCount = await tx.registration.count({
        where: { eventId: id, status: RegistrationStatus.WAITLISTED },
      });
      const current = toEventDetails(
        await tx.event.findUniqueOrThrow({ where: { id }, include: eventDetailsInclude }),
        waitlistCount,
      );
      const changes = decide(current);
      if (Object.values(changes).every((value) => value === undefined)) {
        return current;
      }
      const record = await tx.event.update({ where: { id }, data: changes, include: eventDetailsInclude });
      return toEventDetails(record, waitlistCount);
    });
  }

  async changeStatus(id: string, decide: (current: EventDetails) => EventStatus): Promise<EventDetails | null> {
    if (!isUuid(id)) {
      return null;
    }
    return this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM events WHERE id = ${id}::uuid FOR UPDATE`;
      if (locked.length === 0) {
        return null;
      }
      const waitlistCount = await tx.registration.count({
        where: { eventId: id, status: RegistrationStatus.WAITLISTED },
      });
      const current = toEventDetails(
        await tx.event.findUniqueOrThrow({ where: { id }, include: eventDetailsInclude }),
        waitlistCount,
      );
      const status = decide(current);
      if (status === current.status) {
        return current;
      }
      if (status === EventStatus.CANCELLED) {
        await tx.registration.updateMany({
          where: { eventId: id, status: { not: RegistrationStatus.CANCELLED } },
          data: { status: RegistrationStatus.CANCELLED, position: null, promotedAt: null },
        });
      }
      const record = await tx.event.update({ where: { id }, data: { status }, include: eventDetailsInclude });
      return toEventDetails(record, status === EventStatus.CANCELLED ? 0 : waitlistCount);
    });
  }

  async findById(id: string): Promise<EventDetails | null> {
    // Ids are stored as uuid: anything else cannot exist, and would make PostgreSQL reject the query.
    if (!isUuid(id)) {
      return null;
    }
    const [record, waitlistCount] = await this.prisma.$transaction([
      this.prisma.event.findUnique({ where: { id }, include: eventDetailsInclude }),
      this.prisma.registration.count({ where: { eventId: id, status: RegistrationStatus.WAITLISTED } }),
    ]);
    return record === null ? null : toEventDetails(record, waitlistCount);
  }

  async findActiveNotificationRecipients(eventId: string): Promise<EventNotificationRecipient[]> {
    if (!isUuid(eventId)) {
      return [];
    }
    const records = await this.prisma.registration.findMany({
      where: {
        eventId,
        status: { in: [RegistrationStatus.CONFIRMED, RegistrationStatus.WAITLISTED] },
      },
      include: {
        user: { select: { id: true, displayName: true, email: true } },
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    return records.map((record) => ({
      userId: record.user.id,
      displayName: record.user.displayName,
      email: record.user.email,
      status: record.status,
    }));
  }
}
