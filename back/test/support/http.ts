import { createServer } from "node:http";
import { SignJWT } from "jose";
import { expect } from "vitest";
import type { PrismaClient } from "../../generated/prisma/client.js";
import type { UserRole } from "../../generated/prisma/enums.js";
import { createApp } from "../../src/app.js";
import type { SecurityOptions } from "../../src/app.js";

export const DATABASE_URL =
  process.env["DATABASE_URL"] ?? "postgresql://eventhub:eventhub@localhost:5432/eventhub";
export const TEST_JWT_SECRET = "integration-suite-secret-with-at-least-32-chars";

export interface FieldErrorBody {
  field: string;
  code: string;
  message: string;
}

/** RFC 9457 body served for every non-2xx answer (`src/http/problem-details.ts`). */
export interface ProblemBody {
  type: string;
  title: string;
  status: number;
  detail: string;
  instance: string;
  code: string;
  requestId: string;
  errors?: FieldErrorBody[];
}

export interface ApiResponse {
  status: number;
  headers: Headers;
  text: string;
  json: <T>() => T;
}

export interface RequestOptions {
  method?: string;
  token?: string;
  body?: unknown;
  headers?: Record<string, string>;
}

/** Sends a request to `origin + path` (`path` starts with `/api/...`). The body, if any, is sent as JSON. */
export async function request(origin: string, path: string, options: RequestOptions = {}): Promise<ApiResponse> {
  const headers: Record<string, string> = { ...options.headers };
  if (options.token !== undefined) {
    headers["Authorization"] = `Bearer ${options.token}`;
  }
  let body: string | undefined;
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(options.body);
  }
  const response = await fetch(`${origin}${path}`, { method: options.method ?? "GET", headers, body });
  // `Response.text()` silently drops a leading UTF-8 BOM, which the CSV export must send: decode the raw bytes.
  const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(await response.arrayBuffer());
  return { status: response.status, headers: response.headers, text, json: <T>() => JSON.parse(text) as T };
}

export interface TestApi {
  /** `http://127.0.0.1:<port>`, without the `/api` prefix. */
  origin: string;
  request: (path: string, options?: RequestOptions) => Promise<ApiResponse>;
  close: () => Promise<void>;
}

/** Serves `createApp` on an ephemeral port, backed by the real PostgreSQL database. */
export async function startTestApi(prisma: PrismaClient, security?: Partial<SecurityOptions>): Promise<TestApi> {
  const server = createServer(createApp({ prisma, jwtSecret: TEST_JWT_SECRET, security }));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("The test server is not listening on a TCP port.");
  }
  const origin = `http://127.0.0.1:${address.port}`;
  return {
    origin,
    request: (path, options) => request(origin, path, options),
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}

export interface TokenOptions {
  secret?: string;
  /** Expiration as a Unix timestamp in seconds. Defaults to one hour from now. */
  expiresAt?: number;
  /** Raw claims, for tokens the API must refuse (unknown role, non-UUID subject). */
  claims?: Record<string, unknown>;
  subject?: string;
}

/** Access token shaped like the ones `POST /auth/login` issues (HS256, `sub`, `role`, `exp`). */
export function signToken(userId: string, role: UserRole, options: TokenOptions = {}): Promise<string> {
  return new SignJWT({ role, ...options.claims })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(options.subject ?? userId)
    .setIssuedAt()
    .setExpirationTime(options.expiresAt ?? Math.floor(Date.now() / 1000) + 3600)
    .sign(new TextEncoder().encode(options.secret ?? TEST_JWT_SECRET));
}

/**
 * Asserts a Problem Details answer: status, media type, stable `code`, and the `requestId` echoed in `X-Request-Id`.
 */
export function expectProblem(response: ApiResponse, status: number, code: string): ProblemBody {
  expect(response.status).toBe(status);
  expect(response.headers.get("content-type")).toMatch(/^application\/problem\+json/);
  const problem = response.json<ProblemBody>();
  expect(problem).toMatchObject({ status, code });
  expect(problem.requestId).toBe(response.headers.get("x-request-id"));
  return problem;
}

/** Asserts a `422 VALIDATION_FAILED` (or `400 INVALID_QUERY_PARAM`) listing exactly these field errors, in order. */
export function expectFieldErrors(
  response: ApiResponse,
  expected: readonly { field: string; code: string }[],
  { status = 422, code = "VALIDATION_FAILED" }: { status?: number; code?: string } = {},
): void {
  const problem = expectProblem(response, status, code);
  expect(problem.errors?.map((error) => ({ field: error.field, code: error.code }))).toEqual(expected);
}
