import { execSync } from "node:child_process";
import { PrismaClient } from "@prisma/client";

const TEST_URL = process.env.TEST_DATABASE_URL ?? "postgresql://medapp:medapp@localhost:5432/medapp_test";

// Fresh, seeded test database for every run. Refuses anything not named *_test.
export default async function setup() {
  const dbName = new URL(TEST_URL).pathname.slice(1);
  if (!dbName.endsWith("_test")) {
    throw new Error(`Refusing to wipe "${dbName}": test database names must end in _test`);
  }
  const env = { ...process.env, DATABASE_URL: TEST_URL };
  execSync("npx prisma migrate deploy", { stdio: "inherit", env });

  const prisma = new PrismaClient({ datasourceUrl: TEST_URL });
  const tables = await prisma.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  await prisma.$executeRawUnsafe(`TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(", ")} CASCADE`);
  await prisma.$disconnect();

  execSync("npx tsx prisma/seed.ts", { stdio: "inherit", env });
}
