import { Router } from "express";
import type { RequestHandler } from "express";
import type { AuthController } from "./auth.controller.js";

/** Rate limiters mounted in front of the unauthenticated, brute-forceable routes (`429 TOO_MANY_REQUESTS`). */
export interface AuthRateLimiters {
    login: RequestHandler;
    register: RequestHandler;
}

export function createAuthRouter(controller: AuthController, limiters: AuthRateLimiters): Router {
    const router = Router();
    router.post("/register", limiters.register, controller.register);
    router.post("/login", limiters.login, controller.login);
    return router;
}

export function createMeRouter(controller: AuthController, authenticate: RequestHandler): Router {
    const router = Router();
    router.get("/", authenticate, controller.me);
    return router;
}
