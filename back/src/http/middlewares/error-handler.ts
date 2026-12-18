import type { ErrorRequestHandler } from "express";
import { AppError, PayloadTooLargeError } from "../../errors/app-error.js";
import { createLogger } from "../../lib/logger.js";
import type { Logger } from "../../lib/logger.js";
import { PROBLEM_CONTENT_TYPE, buildProblemDetails } from "../problem-details.js";

/** 4xx status of a client error raised by Express itself or body-parser (http-errors objects), otherwise `null`. */
function httpClientErrorStatus(error: unknown): number | null {
  if (typeof error !== "object" || error === null || !("status" in error)) {
    return null;
  }
  const { status } = error;
  return typeof status === "number" && status >= 400 && status < 500 ? status : null;
}

function toAppError(error: unknown): AppError {
  if (error instanceof AppError) {
    return error;
  }
  const clientStatus = httpClientErrorStatus(error);
  if (clientStatus === 413) {
    return new PayloadTooLargeError();
  }
  if (clientStatus !== null) {
    return new AppError(400, "MALFORMED_REQUEST", "The request could not be parsed.");
  }
  return new AppError(500, "INTERNAL_ERROR", "An unexpected error occurred.");
}

/** Serialises every error as RFC 9457 Problem Details. Never leaks stack traces, SQL or internal paths. */
export function createErrorHandler(logger: Logger = createLogger()): ErrorRequestHandler {
  return (error, req, res, next) => {
    if (res.headersSent) {
      next(error);
      return;
    }

    const appError = toAppError(error);
    const { requestId } = res.locals;
    const path = req.originalUrl.split("?")[0] ?? req.originalUrl;

    if (appError.status >= 500) {
      logger.error("http.unhandled_error", {
        requestId,
        method: req.method,
        path,
        errorName: error instanceof Error ? error.name : "UnknownError",
      });
    }

    // RFC 6750 §3: a 401 on a protected resource names the expected authentication scheme.
    if (appError.code === "UNAUTHENTICATED") {
      res.setHeader("WWW-Authenticate", "Bearer");
    }

    res
      .status(appError.status)
      .type(PROBLEM_CONTENT_TYPE)
      .json(
        buildProblemDetails({
          status: appError.status,
          code: appError.code,
          detail: appError.message,
          instance: path,
          requestId,
          errors: appError.errors,
        }),
      );
  };
}

export const errorHandler: ErrorRequestHandler = createErrorHandler();
