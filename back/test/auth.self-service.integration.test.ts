import { createServer } from "node:http";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { SignJWT } from "jose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "../generated/prisma/client.js";
import { UserRole } from "../generated/prisma/enums.js";
import { createApp } from "../src/app.js";
import { createPrismaClient } from "../src/lib/prisma.js";

const DATABASE_URL =
  process.env["DATABASE_URL"] ?? "postgresql://eventhub:eventhub@localhost:5432/eventhub";
const TEST_JWT_SECRET = "self-service-test-secret-with-at-least-32-chars";
const JWT_KEY = new TextEncoder().encode(TEST_JWT_SECRET);

/** Dedicated UUID namespace (`8995`) so tests never collide with seed or other integration suites. */
function testId(index: number): string {
  return `00000000-0000-4000-8995-${String(index).padStart(12, "0")}`;
}

async function signToken(userId: string, role: UserRole): Promise<string> {
  return new SignJWT({ role })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(userId)
    .setIssuedAt()
    .setExpirationTime("1h")
    .sign(JWT_KEY);
}

interface SessionBody {
  data: {
    accessToken: string;
    tokenType: "Bearer";
    expiresIn: number;
    user: {
      id: string;
      email: string;
      displayName: string;
      role: UserRole;
      createdAt: string;
    };
  };
}

interface ProblemBody {
  code: string;
  status: number;
}

describe("Organizer self-service role upgrade (US22 / SCRUM-61)", () => {
  let prisma: PrismaClient;
  let server: Server;
  let baseUrl = "";

  const participantId = testId(1);
  const existingOrganizerId = testId(2);
  const deletedUserId = testId(3);
  const allUserIds = [participantId, existingOrganizerId, deletedUserId];

  async function cleanup(): Promise<void> {
    await prisma.event.deleteMany({ where: { organizerId: { in: allUserIds } } });
    await prisma.user.deleteMany({ where: { id: { in: allUserIds } } });
  }

  beforeAll(async () => {
    prisma = createPrismaClient(DATABASE_URL);
    await cleanup();

    await prisma.user.createMany({
      data: [
        {
          id: participantId,
          email: "participant.selfservice@example.com",
          passwordHash: "!test",
          displayName: "Ada SelfService",
          role: UserRole.PARTICIPANT,
        },
        {
          id: existingOrganizerId,
          email: "organizer.selfservice@example.com",
          passwordHash: "!test",
          displayName: "Grace SelfService",
          role: UserRole.ORGANIZER,
        },
      ],
    });

    const app = createApp({ prisma, jwtSecret: TEST_JWT_SECRET });
    server = createServer(app);
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  });

  afterAll(async () => {
    if (server !== undefined) {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    }
    if (prisma !== undefined) {
      await cleanup();
      await prisma.$disconnect();
    }
  });

  it("refuse les appels non authentifiés (401 UNAUTHENTICATED)", async () => {
    const res = await fetch(`${baseUrl}/me/organizer-role`, { method: "POST" });
    const body = (await res.json()) as ProblemBody;

    expect(res.status).toBe(401);
    expect(body.code).toBe("UNAUTHENTICATED");
    expect(res.headers.get("www-authenticate")).toBe("Bearer");
  });

  it("passe un PARTICIPANT en ORGANIZER et renvoie un nouveau jeton immédiatement utilisable", async () => {
    const oldToken = await signToken(participantId, UserRole.PARTICIPANT);

    const beforeEvents = await fetch(`${baseUrl}/me/events`, {
      headers: { Authorization: `Bearer ${oldToken}` },
    });
    expect(beforeEvents.status).toBe(403);

    const upgrade = await fetch(`${baseUrl}/me/organizer-role`, {
      method: "POST",
      headers: { Authorization: `Bearer ${oldToken}` },
    });
    const session = (await upgrade.json()) as SessionBody;

    expect(upgrade.status).toBe(200);
    expect(session.data.tokenType).toBe("Bearer");
    expect(session.data.expiresIn).toBe(3600);
    expect(session.data.user).toMatchObject({
      id: participantId,
      email: "participant.selfservice@example.com",
      displayName: "Ada SelfService",
      role: UserRole.ORGANIZER,
    });
    expect(session.data.accessToken).not.toBe(oldToken);

    // Le nouveau jeton ouvre immédiatement les routes organisateur
    const afterEvents = await fetch(`${baseUrl}/me/events`, {
      headers: { Authorization: `Bearer ${session.data.accessToken}` },
    });
    expect(afterEvents.status).toBe(200);

    // GET /me reflète le rôle persisté en base
    const meRes = await fetch(`${baseUrl}/me`, {
      headers: { Authorization: `Bearer ${session.data.accessToken}` },
    });
    const meBody = (await meRes.json()) as { data: { role: UserRole } };
    expect(meRes.status).toBe(200);
    expect(meBody.data.role).toBe(UserRole.ORGANIZER);
  });

  it("est idempotent pour un utilisateur déjà ORGANIZER et renvoie 401 pour un compte supprimé", async () => {
    const orgToken = await signToken(existingOrganizerId, UserRole.ORGANIZER);
    const repeat = await fetch(`${baseUrl}/me/organizer-role`, {
      method: "POST",
      headers: { Authorization: `Bearer ${orgToken}` },
    });
    const session = (await repeat.json()) as SessionBody;

    expect(repeat.status).toBe(200);
    expect(session.data.user.role).toBe(UserRole.ORGANIZER);
    expect(session.data.accessToken.length).toBeGreaterThan(20);

    const ghostToken = await signToken(deletedUserId, UserRole.PARTICIPANT);
    const ghost = await fetch(`${baseUrl}/me/organizer-role`, {
      method: "POST",
      headers: { Authorization: `Bearer ${ghostToken}` },
    });
    const ghostBody = (await ghost.json()) as ProblemBody;
    expect(ghost.status).toBe(401);
    expect(ghostBody.code).toBe("UNAUTHENTICATED");
  });
});
