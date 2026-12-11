import bcrypt from "bcrypt";
import { decodeProtectedHeader, jwtVerify } from "jose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "../generated/prisma/client.js";
import { UserRole } from "../generated/prisma/enums.js";
import { createPrismaClient } from "../src/lib/prisma.js";
import {
  DATABASE_URL,
  TEST_JWT_SECRET,
  expectFieldErrors,
  expectProblem,
  signToken,
  startTestApi,
} from "./support/http.js";
import type { TestApi } from "./support/http.js";

/** Every account of this file uses this domain: `afterAll` deletes them, leftovers of an aborted run included. */
const DOMAIN = "@auth-it.example.com";
const PASSWORD = "correct horse battery";
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

interface UserBody {
  data: { id: string; email: string; displayName: string; role: UserRole; createdAt: string };
}

interface LoginBody {
  data: {
    accessToken: string;
    tokenType: string;
    expiresIn: number;
    user: { id: string; displayName: string; role: UserRole };
  };
}

describe("Auth API: register, login, me (A1-A3, PostgreSQL integration)", () => {
  let prisma: PrismaClient;
  let api: TestApi;

  const register = (body: unknown) => api.request("/api/auth/register", { method: "POST", body });
  const login = (body: unknown) => api.request("/api/auth/login", { method: "POST", body });

  async function cleanup(): Promise<void> {
    await prisma.user.deleteMany({ where: { email: { endsWith: DOMAIN } } });
  }

  beforeAll(async () => {
    prisma = createPrismaClient(DATABASE_URL);
    await cleanup();
    // High limit: this file tests the routes themselves, the limiter has its own tests (security.integration).
    api = await startTestApi(prisma, { authRateLimit: { limit: 1_000, windowMs: 60_000 } });
  });

  afterAll(async () => {
    await api.close();
    await cleanup();
    await prisma.$disconnect();
  });

  describe("POST /api/auth/register", () => {
    it("creates a PARTICIPANT with a normalized email and never returns or stores the password", async () => {
      const response = await register({
        email: `  Ada.Lovelace${DOMAIN.toUpperCase()}  `,
        password: PASSWORD,
        displayName: "  Ada Lovelace  ",
      });

      expect(response.status).toBe(201);
      const { data } = response.json<UserBody>();
      expect(data).toEqual({
        id: data.id,
        email: `ada.lovelace${DOMAIN}`,
        displayName: "Ada Lovelace",
        role: UserRole.PARTICIPANT,
        createdAt: data.createdAt,
      });
      expect(data.id).toMatch(UUID_PATTERN);
      expect(new Date(data.createdAt).toISOString()).toBe(data.createdAt);
      expect(response.text).not.toContain(PASSWORD);

      const stored = await prisma.user.findUniqueOrThrow({ where: { id: data.id } });
      expect(stored.passwordHash).not.toBe(PASSWORD);
      expect(stored.passwordHash).toMatch(/^\$2[aby]\$12\$/);
      await expect(bcrypt.compare(PASSWORD, stored.passwordHash)).resolves.toBe(true);
    });

    it("answers 409 EMAIL_ALREADY_USED for an email already taken, whatever its case", async () => {
      const email = `grace${DOMAIN}`;
      expect((await register({ email, password: PASSWORD, displayName: "Grace" })).status).toBe(201);

      const duplicate = await register({ email: email.toUpperCase(), password: PASSWORD, displayName: "Impostor" });

      expectProblem(duplicate, 409, "EMAIL_ALREADY_USED");
      await expect(prisma.user.count({ where: { email } })).resolves.toBe(1);
    });

    it("never lets the client choose its role", async () => {
      const email = `mallory${DOMAIN}`;
      const response = await register({ email, password: PASSWORD, displayName: "Mallory", role: UserRole.ORGANIZER });

      expectFieldErrors(response, [{ field: "role", code: "UNKNOWN_FIELD" }]);
      await expect(prisma.user.count({ where: { email } })).resolves.toBe(0);
    });

    it.each([
      { case: "malformed email", body: { email: "not-an-email" }, field: "email", code: "INVALID_FORMAT" },
      { case: "email over 254 chars", body: { email: `${"a".repeat(250)}${DOMAIN}` }, field: "email", code: "MAX_LENGTH" },
      { case: "password under 12 chars", body: { password: "short pass!" }, field: "password", code: "MIN_LENGTH" },
      // 37 two-byte characters: long enough in characters, over bcrypt's 72-byte limit.
      { case: "password over 72 bytes", body: { password: "é".repeat(37) }, field: "password", code: "MAX_LENGTH" },
      { case: "blank display name", body: { displayName: "   a   " }, field: "displayName", code: "MIN_LENGTH" },
      { case: "display name over 80 chars", body: { displayName: "x".repeat(81) }, field: "displayName", code: "MAX_LENGTH" },
      { case: "missing password", body: { password: undefined }, field: "password", code: "INVALID_TYPE" },
    ])("refuses a $case with 422 $code and creates nothing", async ({ body, field, code }) => {
      const before = await prisma.user.count({ where: { email: { endsWith: DOMAIN } } });

      const response = await register({ email: `valid${DOMAIN}`, password: PASSWORD, displayName: "Valid", ...body });

      expectFieldErrors(response, [{ field, code }]);
      await expect(prisma.user.count({ where: { email: { endsWith: DOMAIN } } })).resolves.toBe(before);
    });
  });

  describe("POST /api/auth/login", () => {
    const email = `katherine${DOMAIN}`;
    let userId = "";

    beforeAll(async () => {
      const response = await register({ email, password: PASSWORD, displayName: "Katherine" });
      userId = response.json<UserBody>().data.id;
    });

    it("issues a 1-hour HS256 access token carrying the user id and role", async () => {
      const response = await login({ email: email.toUpperCase(), password: PASSWORD });

      expect(response.status).toBe(200);
      const { data } = response.json<LoginBody>();
      expect(data).toEqual({
        accessToken: data.accessToken,
        tokenType: "Bearer",
        expiresIn: 3600,
        user: { id: userId, displayName: "Katherine", role: UserRole.PARTICIPANT },
      });

      expect(decodeProtectedHeader(data.accessToken).alg).toBe("HS256");
      const { payload } = await jwtVerify(data.accessToken, new TextEncoder().encode(TEST_JWT_SECRET));
      expect(payload.sub).toBe(userId);
      expect(payload.role).toBe(UserRole.PARTICIPANT);
      expect((payload.exp ?? 0) - (payload.iat ?? 0)).toBe(3600);
    });

    it("gives the same 401 for a wrong password and an unknown email (no account enumeration)", async () => {
      const wrongPassword = await login({ email, password: "wrong password!!" });
      const unknownEmail = await login({ email: `nobody${DOMAIN}`, password: "wrong password!!" });

      const first = expectProblem(wrongPassword, 401, "INVALID_CREDENTIALS");
      const second = expectProblem(unknownEmail, 401, "INVALID_CREDENTIALS");
      expect({ ...first, requestId: "" }).toEqual({ ...second, requestId: "" });
    });

    it("refuses a malformed body with 422 VALIDATION_FAILED", async () => {
      expectFieldErrors(await login({ email }), [{ field: "password", code: "INVALID_TYPE" }]);
      expectFieldErrors(await login({ email, password: PASSWORD, remember: true }), [
        { field: "remember", code: "UNKNOWN_FIELD" },
      ]);
    });
  });

  describe("GET /api/me", () => {
    it("returns the profile of the token's owner, the token coming from a real login", async () => {
      const email = `margaret${DOMAIN}`;
      const created = (await register({ email, password: PASSWORD, displayName: "Margaret" })).json<UserBody>();
      const { accessToken } = (await login({ email, password: PASSWORD })).json<LoginBody>().data;

      const response = await api.request("/api/me", { token: accessToken });
      // The scheme is case-insensitive (RFC 7235).
      const lowercaseScheme = await api.request("/api/me", { headers: { Authorization: `bearer ${accessToken}` } });

      expect(response.status).toBe(200);
      expect(response.json<UserBody>()).toEqual(created);
      expect(response.text).not.toMatch(/password/i);
      expect(lowercaseScheme.status).toBe(200);
    });

    it("answers 401 once the account behind a still-valid token has been deleted", async () => {
      const email = `hedy${DOMAIN}`;
      await register({ email, password: PASSWORD, displayName: "Hedy" });
      const { accessToken } = (await login({ email, password: PASSWORD })).json<LoginBody>().data;
      await prisma.user.delete({ where: { email } });

      const response = await api.request("/api/me", { token: accessToken });

      expectProblem(response, 401, "UNAUTHENTICATED");
      expect(response.headers.get("www-authenticate")).toBe("Bearer");
    });

    it("refuses expired tokens and tokens whose claims the API does not issue", async () => {
      // The account exists and a well-formed token is accepted: only the token itself can cause the 401s below.
      const created = await register({ email: `ellen${DOMAIN}`, password: PASSWORD, displayName: "Ellen" });
      const userId = created.json<UserBody>().data.id;
      const valid = await signToken(userId, UserRole.PARTICIPANT);
      expect((await api.request("/api/me", { token: valid })).status).toBe(200);

      const tokens = await Promise.all([
        signToken(userId, UserRole.PARTICIPANT, { expiresAt: Math.floor(Date.now() / 1000) - 60 }),
        signToken(userId, UserRole.PARTICIPANT, { claims: { role: "ADMIN" } }),
        signToken(userId, UserRole.PARTICIPANT, { subject: userId.toUpperCase().replaceAll("-", "") }),
      ]);

      for (const token of tokens) {
        const response = await api.request("/api/me", { token });
        expectProblem(response, 401, "UNAUTHENTICATED");
        expect(response.headers.get("www-authenticate")).toBe("Bearer");
      }
    });
  });
});
