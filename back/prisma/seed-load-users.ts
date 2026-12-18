/**
 * Idempotent seed for k6 load-testing participant accounts (`SCRUM-74` / US29).
 * Uses dedicated UUID namespace `8900` (`00000000-0000-4000-8900-000000000001..150`)
 * so it never collides with `db:seed` (`8100`/`8200`/`8300`) or integration tests (`8941`+).
 */
import bcrypt from "bcrypt";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient, UserRole } from "../generated/prisma/client.js";

const connectionString = process.env["DATABASE_URL"];
if (connectionString === undefined || connectionString === "") {
  throw new Error("DATABASE_URL is required to seed load-test users.");
}

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

const LOAD_USER_COUNT = 150;
const BCRYPT_ROUNDS = 12;
const PASSWORD = process.env["LOAD_USER_PASSWORD"] ?? "correct horse battery";

function loadUserId(index: number): string {
  return `00000000-0000-4000-8900-${String(index).padStart(12, "0")}`;
}

async function main(): Promise<void> {
  const passwordHash = await bcrypt.hash(PASSWORD, BCRYPT_ROUNDS);

  const users = Array.from({ length: LOAD_USER_COUNT }, (_, idx) => {
    const seq = idx + 1;
    const padded = String(seq).padStart(3, "0");
    return {
      id: loadUserId(seq),
      email: `load-user-${padded}@perf.eventhub.local`,
      displayName: `Load User ${padded}`,
      role: UserRole.PARTICIPANT,
      passwordHash,
    };
  });

  await prisma.$transaction(async (tx) => {
    for (const user of users) {
      await tx.user.upsert({
        where: { id: user.id },
        create: user,
        update: {
          email: user.email,
          displayName: user.displayName,
          role: user.role,
          passwordHash: user.passwordHash,
        },
      });
    }
  });

  console.info(`Load-test seed complete: ${users.length} participants ready.`);
}

main()
  .catch((error: unknown) => {
    console.error("Load-test seed failed.", error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
