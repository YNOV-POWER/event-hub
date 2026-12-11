import type { Prisma, PrismaClient } from "../../generated/prisma/client.js";
import { EventCategory, EventStatus, UserRole } from "../../generated/prisma/enums.js";

export const HOUR_MS = 3_600_000;
export const DAY_MS = 24 * HOUR_MS;

/**
 * Fixed UUID in a namespace owned by one test file (4 hex digits, e.g. `8951`), so that test files never collide with
 * each other nor with `db:seed` (`8100`, `8200`, `8300`). Namespaces already taken:
 * - `8941`-`8943`: registrants.integration
 * - `8951`-`8952`: events.management.integration
 * - `8961`-`8963`: events.catalogue.integration
 * - `8981`-`8983`: events.lifecycle.integration
 * - `8991`-`8993`: registrations.integration
 * - `8994`-`8996`: security.integration, `8994` shared with events.dashboard.integration and `8995` with
 *   auth.self-service.integration
 */
export function namespacedId(namespace: string, index: number): string {
  return `00000000-0000-4000-${namespace}-${String(index).padStart(12, "0")}`;
}

/** A user row that cannot log in (`!` is never a bcrypt hash): tests authenticate with `signToken`. */
export function userRow(
  id: string,
  email: string,
  role: UserRole = UserRole.PARTICIPANT,
  displayName = email.split("@")[0] ?? "Test user",
): Prisma.UserCreateManyInput {
  return { id, email, role, displayName, passwordHash: "!test" };
}

/** A PUBLISHED workshop of 10 seats lasting 2 hours, unless `fields` says otherwise. */
export function eventRow(
  fields: { id: string; organizerId: string; startsAt: Date } & Partial<Prisma.EventCreateManyInput>,
): Prisma.EventCreateManyInput {
  return {
    title: `Event ${fields.id.slice(-4)}`,
    description: "",
    category: EventCategory.WORKSHOP,
    location: "Lyon",
    endsAt: new Date(fields.startsAt.getTime() + 2 * HOUR_MS),
    capacity: 10,
    status: EventStatus.PUBLISHED,
    ...fields,
  };
}

/** Deletes these users, every event they organize and every registration to or from them. */
export async function deleteUsersAndTheirData(prisma: PrismaClient, userIds: readonly string[]): Promise<void> {
  const ids = [...userIds];
  await prisma.registration.deleteMany({
    where: { OR: [{ userId: { in: ids } }, { event: { organizerId: { in: ids } } }] },
  });
  await prisma.event.deleteMany({ where: { organizerId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
}
