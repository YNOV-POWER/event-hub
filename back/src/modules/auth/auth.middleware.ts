import type { Request, RequestHandler, Response } from "express";
import type { UserRole } from "../../../generated/prisma/enums.js";
import { ForbiddenError, UnauthenticatedError } from "../../errors/app-error.js";
import type { AuthService, AuthenticatedUser } from "./auth.service.js";

declare global {
    // eslint-disable-next-line @typescript-eslint/no-namespace -- Express exposes its augmentation points through this global namespace.
    namespace Express {
        interface Locals {
            /** Set by `requireAuth` or `identifyCaller` once the access token has been verified. */
            authUser?: AuthenticatedUser;
        }
    }
}

const BEARER_PATTERN = /^Bearer (\S+)$/i;

/** Identity carried by a valid `Authorization: Bearer <token>` header, `null` when it is absent, malformed or invalid. */
async function readAuthUser(authService: AuthService, req: Request): Promise<AuthenticatedUser | null> {
    const token = BEARER_PATTERN.exec(req.get("Authorization") ?? "")?.[1];
    return token === undefined ? null : authService.verifyAccessToken(token);
}

/** Contract §2: a protected route without a valid `Authorization: Bearer <token>` header answers `401 UNAUTHENTICATED`. */
export function requireAuth(authService: AuthService): RequestHandler {
    return async (req, res, next) => {
        const authUser = await readAuthUser(authService, req);
        if (authUser === null) {
            throw new UnauthenticatedError();
        }
        res.locals.authUser = authUser;
        next();
    };
}

/**
 * For public routes whose answer depends on the caller (E2: a DRAFT is visible to its organizer).
 * A valid token sets the identity; an absent, malformed, invalid or expired one leaves the caller anonymous
 * instead of answering 401, since a public route has no 401 in the contract. Read it with `findAuthUser(res)`.
 */
export function identifyCaller(authService: AuthService): RequestHandler {
    return async (req, res, next) => {
        const authUser = await readAuthUser(authService, req);
        if (authUser !== null) {
            res.locals.authUser = authUser;
        }
        next();
    };
}

/**
 * Contract §2: an authenticated caller without one of `roles` answers `403 FORBIDDEN`.
 * Mount after `requireAuth`. The role is the one signed in the access token (valid 1 hour).
 */
export function requireRole(...roles: readonly UserRole[]): RequestHandler {
    const message = `${roles.map((role) => role.charAt(0) + role.slice(1).toLowerCase()).join(" or ")} role required.`;
    return (_req, res, next) => {
        if (!roles.includes(getAuthUser(res).role)) {
            throw new ForbiddenError(message);
        }
        next();
    };
}

/** Identity set by `requireAuth`. Reaching a handler without it is a wiring error, not a client error. */
export function getAuthUser(res: Response): AuthenticatedUser {
    const authUser = findAuthUser(res);
    if (authUser === null) {
        throw new Error("requireAuth must run before this handler.");
    }
    return authUser;
}

/** Identity set by `identifyCaller` (or `requireAuth`), `null` for an anonymous caller. */
export function findAuthUser(res: Response): AuthenticatedUser | null {
    return res.locals.authUser ?? null;
}
