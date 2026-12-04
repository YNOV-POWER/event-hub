/** Stable business error codes from the API contract (§5.1). The front relies on them, never on messages. */
export type ErrorCode =
  | "MALFORMED_REQUEST"
  | "PAYLOAD_TOO_LARGE"
  | "INVALID_QUERY_PARAM"
  | "UNAUTHENTICATED"
  | "INVALID_CREDENTIALS"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "EMAIL_ALREADY_USED"
  | "INVALID_STATE_TRANSITION"
  | "EVENT_NOT_EDITABLE"
  | "CAPACITY_BELOW_CONFIRMED"
  | "ALREADY_REGISTERED"
  | "EVENT_FULL"
  | "REGISTRATION_CLOSED"
  | "VALIDATION_FAILED"
  | "TOO_MANY_REQUESTS"
  | "INTERNAL_ERROR";

export interface FieldError {
  /** Dotted path of the offending field or query parameter. */
  field: string;
  code: string;
  message: string;
}

export class AppError extends Error {
  readonly status: number;
  readonly code: ErrorCode;
  readonly errors: readonly FieldError[] | undefined;

  constructor(status: number, code: ErrorCode, message: string, errors?: readonly FieldError[]) {
    super(message);
    this.name = "AppError";
    this.status = status;
    this.code = code;
    this.errors = errors;
  }
}

export class NotFoundError extends AppError {
  constructor(message = "Resource not found.") {
    super(404, "NOT_FOUND", message);
    this.name = "NotFoundError";
  }
}

export class InvalidQueryParamError extends AppError {
  constructor(errors: readonly FieldError[]) {
    super(400, "INVALID_QUERY_PARAM", "One or more query parameters are invalid.", errors);
    this.name = "InvalidQueryParamError";
  }
}

export class ValidationError extends AppError {
  constructor(errors: readonly FieldError[]) {
    super(422, "VALIDATION_FAILED", "Request validation failed.", errors);
    this.name = "ValidationError";
  }
}

export class EmailAlreadyUsedError extends AppError {
  constructor() {
    super(409, "EMAIL_ALREADY_USED", "An account with this email already exists.");
    this.name = "EmailAlreadyUsedError";
  }
}

export class InvalidCredentialsError extends AppError {
  constructor() {
    super(401, "INVALID_CREDENTIALS", "Email or password is incorrect.");
    this.name = "InvalidCredentialsError";
  }
}

export class UnauthenticatedError extends AppError {
  constructor() {
    super(401, "UNAUTHENTICATED", "A valid access token is required.");
    this.name = "UnauthenticatedError";
  }
}

export class EventNotEditableError extends AppError {
  constructor() {
    super(409, "EVENT_NOT_EDITABLE", "A cancelled event cannot be edited.");
    this.name = "EventNotEditableError";
  }
}

/** R6: the capacity of an event cannot drop below its confirmed registrations. */
export class CapacityBelowConfirmedError extends AppError {
  constructor(confirmedCount: number) {
    super(409, "CAPACITY_BELOW_CONFIRMED", `capacity cannot be lower than confirmedCount (${confirmedCount}).`);
    this.name = "CapacityBelowConfirmedError";
  }
}

export class InvalidStateTransitionError extends AppError {
  constructor(message: string) {
    super(409, "INVALID_STATE_TRANSITION", message);
    this.name = "InvalidStateTransitionError";
  }
}

export class ForbiddenError extends AppError {
  constructor(message = "You do not have permission to perform this action.") {
    super(403, "FORBIDDEN", message);
    this.name = "ForbiddenError";
  }
}

export class AlreadyRegisteredError extends AppError {
  constructor() {
    super(409, "ALREADY_REGISTERED", "Participant is already registered for this event.");
    this.name = "AlreadyRegisteredError";
  }
}

export class EventFullError extends AppError {
  constructor() {
    super(409, "EVENT_FULL", "No remaining seats for this event.");
    this.name = "EventFullError";
  }
}

export class RegistrationClosedError extends AppError {
  constructor(message = "Registrations are closed for this event.") {
    super(422, "REGISTRATION_CLOSED", message);
    this.name = "RegistrationClosedError";
  }
}

export class PayloadTooLargeError extends AppError {
  constructor() {
    super(413, "PAYLOAD_TOO_LARGE", "The request body exceeds the allowed size.");
    this.name = "PayloadTooLargeError";
  }
}

export class TooManyRequestsError extends AppError {
  constructor() {
    super(429, "TOO_MANY_REQUESTS", "Too many requests, please retry later.");
    this.name = "TooManyRequestsError";
  }
}
