import { z } from "zod";
import { RegistrationStatus } from "../../../generated/prisma/enums.js";
import { InvalidQueryParamError } from "../../errors/app-error.js";
import type { FieldError } from "../../errors/app-error.js";
import type { MyRegistrationsTimeframe } from "./registration.model.js";

export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;
const MAX_PAGE = 1_000_000_000;

const STATUS_VALUES = Object.values(RegistrationStatus);
const ACTIVE_REGISTRANT_STATUSES: readonly RegistrationStatus[] = [
  RegistrationStatus.CONFIRMED,
  RegistrationStatus.WAITLISTED,
];
const TIMEFRAME_VALUES = ["upcoming", "past", "all"] as const;

export interface ListMyRegistrationsParams {
  page: number;
  pageSize: number;
  statuses: readonly RegistrationStatus[] | undefined;
  timeframe: MyRegistrationsTimeframe;
}

export interface ListEventRegistrationsParams {
  page: number;
  pageSize: number;
  statuses: readonly RegistrationStatus[];
}

export interface ExportEventRegistrationsParams {
  statuses: readonly RegistrationStatus[];
}

const singleValue = (name: string) => z.string({ error: `${name} must be provided once.` });

const integerParam = (name: string, min: number, max: number) =>
  singleValue(name)
    .regex(/^\d+$/, { error: `${name} must be an integer.` })
    .transform(Number)
    .pipe(
      z
        .number()
        .min(min, { error: `${name} must be >= ${min}.` })
        .max(max, { error: `${name} must be <= ${max}.` }),
    );

const statusFilterParam = singleValue("status")
  .transform((value) => value.split(","))
  .pipe(
    z.array(
      z.enum(RegistrationStatus, {
        error: `status values must be among ${STATUS_VALUES.join(", ")}.`,
      }),
    ),
  );

const listMyRegistrationsQuerySchema = z.strictObject({
  page: integerParam("page", 1, MAX_PAGE).optional(),
  pageSize: integerParam("pageSize", 1, MAX_PAGE_SIZE).optional(),
  status: statusFilterParam.optional(),
  timeframe: z
    .enum(TIMEFRAME_VALUES, {
      error: `timeframe must be one of ${TIMEFRAME_VALUES.join(", ")}.`,
    })
    .optional(),
});

const listEventRegistrationsQuerySchema = z.strictObject({
  page: integerParam("page", 1, MAX_PAGE).optional(),
  pageSize: integerParam("pageSize", 1, MAX_PAGE_SIZE).optional(),
  status: statusFilterParam.optional(),
});

const exportEventRegistrationsQuerySchema = z.strictObject({
  status: statusFilterParam.optional(),
});

const SIZE_CODES: Record<string, { min: string; max: string }> = {
  string: { min: "MIN_LENGTH", max: "MAX_LENGTH" },
  number: { min: "MIN_VALUE", max: "MAX_VALUE" },
};

function issueCode(issue: z.core.$ZodIssue): string {
  switch (issue.code) {
    case "invalid_type":
      return "INVALID_TYPE";
    case "invalid_format":
      return "INVALID_FORMAT";
    case "invalid_value":
      return "INVALID_VALUE";
    case "too_small":
      return SIZE_CODES[issue.origin]?.min ?? "TOO_SMALL";
    case "too_big":
      return SIZE_CODES[issue.origin]?.max ?? "TOO_BIG";
    default:
      return "INVALID_VALUE";
  }
}

function toFieldErrors(error: z.ZodError): FieldError[] {
  return error.issues.flatMap((issue): FieldError[] => {
    if (issue.code === "unrecognized_keys") {
      return issue.keys.map((key) => ({
        field: key,
        code: "UNKNOWN_PARAMETER",
        message: `${key} is not a supported query parameter.`,
      }));
    }
    return [{ field: String(issue.path[0] ?? ""), code: issueCode(issue), message: issue.message }];
  });
}

/** Parses `GET /me/registrations` query parameters. Unknown or invalid parameters raise `400 INVALID_QUERY_PARAM`. */
export function parseListMyRegistrationsQuery(query: unknown): ListMyRegistrationsParams {
  const result = listMyRegistrationsQuerySchema.safeParse(query);
  if (!result.success) {
    throw new InvalidQueryParamError(toFieldErrors(result.error));
  }
  const { page, pageSize, status, timeframe } = result.data;
  return {
    page: page ?? 1,
    pageSize: pageSize ?? DEFAULT_PAGE_SIZE,
    statuses: status === undefined ? undefined : [...new Set(status)],
    timeframe: timeframe ?? "all",
  };
}

/**
 * Parses `GET /events/{id}/registrations` query parameters. Defaults `status` to active
 * registrations (`CONFIRMED`, `WAITLISTED`) when omitted.
 */
export function parseListEventRegistrationsQuery(query: unknown): ListEventRegistrationsParams {
  const result = listEventRegistrationsQuerySchema.safeParse(query);
  if (!result.success) {
    throw new InvalidQueryParamError(toFieldErrors(result.error));
  }
  const { page, pageSize, status } = result.data;
  return {
    page: page ?? 1,
    pageSize: pageSize ?? DEFAULT_PAGE_SIZE,
    statuses: status === undefined ? ACTIVE_REGISTRANT_STATUSES : [...new Set(status)],
  };
}

/** Parses `GET /events/{id}/registrations/export` query parameters. */
export function parseExportEventRegistrationsQuery(query: unknown): ExportEventRegistrationsParams {
  const result = exportEventRegistrationsQuerySchema.safeParse(query);
  if (!result.success) {
    throw new InvalidQueryParamError(toFieldErrors(result.error));
  }
  const { status } = result.data;
  return {
    statuses: status === undefined ? ACTIVE_REGISTRANT_STATUSES : [...new Set(status)],
  };
}
