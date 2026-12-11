import { Prisma } from "../../../generated/prisma/client.js";
import type { PrismaClient } from "../../../generated/prisma/client.js";
import { EventStatus, RegistrationStatus } from "../../../generated/prisma/enums.js";
import { AlreadyRegisteredError, UnauthenticatedError } from "../../errors/app-error.js";
import type {
  EventOwnershipSummary,
  EventRegistrantDetails,
  EventRegistrationsCriteria,
  EventRegistrationsPage,
  LockedEventSnapshot,
  MyRegistrationDetails,
  MyRegistrationsCriteria,
  MyRegistrationsPage,
  RegistrationRecord,
} from "./registration.model.js";
import { isUuid } from "../../lib/uuid.js";

export interface EventRegistrationTx {
  findByUser(userId: string): Promise<RegistrationRecord | null>;
  countConfirmed(): Promise<number>;
  nextWaitlistPosition(): Promise<number>;
  createConfirmed(userId: string, now: Date): Promise<RegistrationRecord>;
  createWaitlisted(userId: string, position: number, now: Date): Promise<RegistrationRecord>;
  reactivateAsConfirmed(registrationId: string, now: Date): Promise<RegistrationRecord>;
  reactivateAsWaitlisted(
    registrationId: string,
    position: number,
    now: Date,
  ): Promise<RegistrationRecord>;
  findNextWaitlisted(): Promise<RegistrationRecord | null>;
  promoteToConfirmed(registrationId: string, promotedAt: Date): Promise<RegistrationRecord>;
  shiftWaitlistAfter(removedPosition: number): Promise<void>;
  cancel(registrationId: string): Promise<void>;
}

export interface RegistrationRepository {
  /**
   * Acquires an exclusive row-level lock (`SELECT ... FOR UPDATE`) on the target event inside
   * a database transaction so concurrent seat allocations and cancellations serialize atomically.
   */
  withLockedEvent<T>(
    eventId: string,
    work: (event: LockedEventSnapshot | null, tx: EventRegistrationTx) => Promise<T>,
  ): Promise<T>;
  findByUser(criteria: MyRegistrationsCriteria): Promise<MyRegistrationsPage>;
  findEventOwnership(eventId: string): Promise<EventOwnershipSummary | null>;
  findByEvent(criteria: EventRegistrationsCriteria): Promise<EventRegistrationsPage>;
  findAllByEvent(
    eventId: string,
    statuses: readonly RegistrationStatus[],
  ): Promise<EventRegistrantDetails[]>;
}

const EVENT_STATUSES: readonly string[] = Object.values(EventStatus);

/** Generous wait/timeout so bursts of concurrent requests queue cleanly on the connection pool. */
const SERIALIZED_TX_OPTIONS = {
  maxWait: 15_000,
  timeout: 15_000,
} as const;

interface RawLockedEventRow {
  id: string;
  status: string;
  startsAt: Date;
  endsAt: Date;
  capacity: number;
  organizerId: string;
}

function isEventStatus(value: string): value is EventStatus {
  return EVENT_STATUSES.includes(value);
}

const myRegistrationInclude = {
  event: {
    select: {
      id: true,
      title: true,
      description: true,
      category: true,
      location: true,
      startsAt: true,
      endsAt: true,
      status: true,
    },
  },
} satisfies Prisma.RegistrationInclude;

type MyRegistrationRecord = Prisma.RegistrationGetPayload<{ include: typeof myRegistrationInclude }>;

const eventRegistrantInclude = {
  user: {
    select: {
      id: true,
      displayName: true,
      email: true,
    },
  },
} satisfies Prisma.RegistrationInclude;

type EventRegistrantRecord = Prisma.RegistrationGetPayload<{ include: typeof eventRegistrantInclude }>;

const EVENT_REGISTRANT_ORDER: Prisma.RegistrationOrderByWithRelationInput[] = [
  { status: "asc" },
  { position: { sort: "asc", nulls: "last" } },
  { createdAt: "asc" },
  { id: "asc" },
];

function toMyRegistrationDetails(record: MyRegistrationRecord): MyRegistrationDetails {
  return {
    id: record.id,
    eventId: record.eventId,
    status: record.status,
    position: record.position,
    promotedAt: record.promotedAt,
    createdAt: record.createdAt,
    event: {
      id: record.event.id,
      title: record.event.title,
      description: record.event.description,
      category: record.event.category,
      location: record.event.location,
      startsAt: record.event.startsAt,
      endsAt: record.event.endsAt,
      status: record.event.status,
    },
  };
}

function toEventRegistrantDetails(record: EventRegistrantRecord): EventRegistrantDetails {
  return {
    id: record.id,
    userId: record.user.id,
    displayName: record.user.displayName,
    email: record.user.email,
    status: record.status,
    position: record.position,
    createdAt: record.createdAt,
  };
}

function buildMyRegistrationsWhere(criteria: MyRegistrationsCriteria): Prisma.RegistrationWhereInput {
  const conditions: Prisma.RegistrationWhereInput[] = [{ userId: criteria.userId }];

  if (criteria.statuses !== undefined) {
    conditions.push({ status: { in: [...criteria.statuses] } });
  }

  if (criteria.timeframe === "upcoming") {
    conditions.push({
      status: { not: RegistrationStatus.CANCELLED },
      event: {
        status: { not: EventStatus.CANCELLED },
        endsAt: { gte: criteria.now },
      },
    });
  } else if (criteria.timeframe === "past") {
    conditions.push({
      OR: [
        { status: RegistrationStatus.CANCELLED },
        { event: { status: EventStatus.CANCELLED } },
        { event: { endsAt: { lt: criteria.now } } },
      ],
    });
  }

  return conditions.length === 1 ? conditions[0]! : { AND: conditions };
}

export class PrismaRegistrationRepository implements RegistrationRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async withLockedEvent<T>(
    eventId: string,
    work: (event: LockedEventSnapshot | null, tx: EventRegistrationTx) => Promise<T>,
  ): Promise<T> {
    if (!isUuid(eventId)) {
      const noopTx: EventRegistrationTx = {
        findByUser: () => Promise.resolve(null),
        countConfirmed: () => Promise.resolve(0),
        nextWaitlistPosition: () => Promise.resolve(1),
        createConfirmed: () => Promise.reject(new Error("Cannot create registration without a valid event.")),
        createWaitlisted: () =>
          Promise.reject(new Error("Cannot create waitlisted registration without a valid event.")),
        reactivateAsConfirmed: () =>
          Promise.reject(new Error("Cannot reactivate registration without a valid event.")),
        reactivateAsWaitlisted: () =>
          Promise.reject(new Error("Cannot reactivate waitlisted registration without a valid event.")),
        findNextWaitlisted: () => Promise.resolve(null),
        promoteToConfirmed: () =>
          Promise.reject(new Error("Cannot promote registration without a valid event.")),
        shiftWaitlistAfter: () => Promise.resolve(),
        cancel: () => Promise.resolve(),
      };
      return work(null, noopTx);
    }

    return this.prisma.$transaction(async (prismaTx) => {
      const rows = await prismaTx.$queryRaw<RawLockedEventRow[]>`
        SELECT
          id,
          status::text AS status,
          starts_at AS "startsAt",
          ends_at AS "endsAt",
          capacity,
          organizer_id AS "organizerId"
        FROM events
        WHERE id = ${eventId}::uuid
        FOR UPDATE
      `;

      const row = rows[0];
      const lockedEvent: LockedEventSnapshot | null =
        row !== undefined && isEventStatus(row.status)
          ? {
              id: row.id,
              status: row.status,
              startsAt: row.startsAt,
              endsAt: row.endsAt,
              capacity: row.capacity,
              organizerId: row.organizerId,
            }
          : null;

      const txAdapter: EventRegistrationTx = {
        findByUser: (userId) =>
          prismaTx.registration.findUnique({
            where: { eventId_userId: { eventId, userId } },
          }),
        countConfirmed: () =>
          prismaTx.registration.count({
            where: { eventId, status: RegistrationStatus.CONFIRMED },
          }),
        nextWaitlistPosition: async () => {
          const aggregate = await prismaTx.registration.aggregate({
            where: { eventId, status: RegistrationStatus.WAITLISTED },
            _max: { position: true },
          });
          return (aggregate._max.position ?? 0) + 1;
        },
        createConfirmed: async (userId, now) => {
          try {
            return await prismaTx.registration.create({
              data: {
                eventId,
                userId,
                status: RegistrationStatus.CONFIRMED,
                position: null,
                promotedAt: null,
                createdAt: now,
              },
            });
          } catch (error) {
            if (error instanceof Prisma.PrismaClientKnownRequestError) {
              if (error.code === "P2002") {
                throw new AlreadyRegisteredError();
              }
              if (error.code === "P2003") {
                throw new UnauthenticatedError();
              }
            }
            throw error;
          }
        },
        createWaitlisted: async (userId, position, now) => {
          try {
            return await prismaTx.registration.create({
              data: {
                eventId,
                userId,
                status: RegistrationStatus.WAITLISTED,
                position,
                promotedAt: null,
                createdAt: now,
              },
            });
          } catch (error) {
            if (error instanceof Prisma.PrismaClientKnownRequestError) {
              if (error.code === "P2002") {
                throw new AlreadyRegisteredError();
              }
              if (error.code === "P2003") {
                throw new UnauthenticatedError();
              }
            }
            throw error;
          }
        },
        reactivateAsConfirmed: (registrationId, now) =>
          prismaTx.registration.update({
            where: { id: registrationId },
            data: {
              status: RegistrationStatus.CONFIRMED,
              position: null,
              promotedAt: null,
              createdAt: now,
            },
          }),
        reactivateAsWaitlisted: (registrationId, position, now) =>
          prismaTx.registration.update({
            where: { id: registrationId },
            data: {
              status: RegistrationStatus.WAITLISTED,
              position,
              promotedAt: null,
              createdAt: now,
            },
          }),
        findNextWaitlisted: () =>
          prismaTx.registration.findFirst({
            where: { eventId, status: RegistrationStatus.WAITLISTED },
            orderBy: [{ position: "asc" }, { createdAt: "asc" }, { id: "asc" }],
          }),
        promoteToConfirmed: (registrationId, promotedAt) =>
          prismaTx.registration.update({
            where: { id: registrationId },
            data: {
              status: RegistrationStatus.CONFIRMED,
              position: null,
              promotedAt,
            },
          }),
        shiftWaitlistAfter: async (removedPosition) => {
          await prismaTx.registration.updateMany({
            where: {
              eventId,
              status: RegistrationStatus.WAITLISTED,
              position: { gt: removedPosition },
            },
            data: {
              position: { decrement: 1 },
            },
          });
        },
        cancel: async (registrationId) => {
          await prismaTx.registration.update({
            where: { id: registrationId },
            data: {
              status: RegistrationStatus.CANCELLED,
              position: null,
              promotedAt: null,
            },
          });
        },
      };

      return work(lockedEvent, txAdapter);
    }, SERIALIZED_TX_OPTIONS);
  }

  async findByUser(criteria: MyRegistrationsCriteria): Promise<MyRegistrationsPage> {
    const where = buildMyRegistrationsWhere(criteria);
    const [total, records] = await this.prisma.$transaction([
      this.prisma.registration.count({ where }),
      this.prisma.registration.findMany({
        where,
        include: myRegistrationInclude,
        orderBy: [{ event: { startsAt: "asc" } }, { id: "asc" }],
        skip: criteria.offset,
        take: criteria.limit,
      }),
    ]);

    return {
      items: records.map(toMyRegistrationDetails),
      total,
    };
  }

  async findEventOwnership(eventId: string): Promise<EventOwnershipSummary | null> {
    if (!isUuid(eventId)) {
      return null;
    }
    return this.prisma.event.findUnique({
      where: { id: eventId },
      select: {
        id: true,
        title: true,
        status: true,
        organizerId: true,
      },
    });
  }

  async findByEvent(criteria: EventRegistrationsCriteria): Promise<EventRegistrationsPage> {
    const where: Prisma.RegistrationWhereInput = {
      eventId: criteria.eventId,
      status: { in: [...criteria.statuses] },
    };
    const [total, records] = await this.prisma.$transaction([
      this.prisma.registration.count({ where }),
      this.prisma.registration.findMany({
        where,
        include: eventRegistrantInclude,
        orderBy: EVENT_REGISTRANT_ORDER,
        skip: criteria.offset,
        take: criteria.limit,
      }),
    ]);

    return {
      items: records.map(toEventRegistrantDetails),
      total,
    };
  }

  async findAllByEvent(
    eventId: string,
    statuses: readonly RegistrationStatus[],
  ): Promise<EventRegistrantDetails[]> {
    const records = await this.prisma.registration.findMany({
      where: {
        eventId,
        status: { in: [...statuses] },
      },
      include: eventRegistrantInclude,
      orderBy: EVENT_REGISTRANT_ORDER,
    });
    return records.map(toEventRegistrantDetails);
  }
}
