import { z } from "zod";
import { EventCategory } from "../../../generated/prisma/enums.js";
import type { EventChanges, NewEventInput } from "./event.model.js";

const CATEGORY_VALUES = Object.values(EventCategory);
/** `events.capacity` is a PostgreSQL `integer`. */
const MAX_CAPACITY = 2_147_483_647;

const requiredString = (name: string) =>
  z.string({ error: (issue) => (issue.input === undefined ? `${name} is required.` : `${name} must be a string.`) });

const dateTime = (name: string) =>
  z.iso
    .datetime({
      error: (issue) =>
        issue.input === undefined
          ? `${name} is required.`
          : `${name} must be an ISO 8601 UTC date-time, e.g. 2026-12-10T18:00:00Z.`,
    })
    .transform((value) => new Date(value));

/** Rules of each editable field (contract §1.2), shared by E4 (create) and E5 (update). */
const eventFields = {
  title: requiredString("title")
    .trim()
    .min(3, { error: "title must contain at least 3 characters." })
    .max(120, { error: "title must contain at most 120 characters." }),
  description: z
    .string({ error: "description must be a string." })
    .max(5000, { error: "description must contain at most 5000 characters." }),
  category: z.enum(EventCategory, {
    error: (issue) =>
      issue.input === undefined ? "category is required." : `category must be one of ${CATEGORY_VALUES.join(", ")}.`,
  }),
  location: requiredString("location")
    .trim()
    .min(1, { error: "location must not be empty." })
    .max(200, { error: "location must contain at most 200 characters." }),
  startsAt: dateTime("startsAt"),
  endsAt: dateTime("endsAt"),
  capacity: z
    .int({ error: (issue) => (issue.input === undefined ? "capacity is required." : "capacity must be an integer.") })
    .min(1, { error: "capacity must be >= 1." })
    .max(MAX_CAPACITY, { error: `capacity must be <= ${MAX_CAPACITY}.` }),
};

/**
 * E4 body (US05). Unknown fields are refused, including `status` and `organizerId`: an event is always created
 * as a DRAFT owned by the caller. "startsAt in the future" depends on the clock and is checked by the service.
 */
export const createEventSchema = z
  .strictObject({ ...eventFields, description: eventFields.description.default("") })
  .refine((event) => event.endsAt > event.startsAt, {
    path: ["endsAt"],
    error: "endsAt must be after startsAt.",
    params: { code: "INVALID_RANGE" },
    // Zod still runs object refinements when a field failed: only compare two valid dates.
    when: (payload) => payload.issues.every((issue) => issue.path?.[0] !== "startsAt" && issue.path?.[0] !== "endsAt"),
  }) satisfies z.ZodType<NewEventInput>;

/**
 * E5 body (US07): any subset of the editable fields, with the same rules as E4; an absent field is left unchanged.
 * Unknown fields are refused, including `status` (changed by publish and cancel) and `organizerId`.
 * Rules that depend on the stored event (dates order, startsAt in the future, R6) are checked by the service.
 */
export const updateEventSchema = z.strictObject(eventFields).partial() satisfies z.ZodType<EventChanges>;
