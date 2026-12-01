import path from "node:path";

import { loadLocalEnv } from "@/lib/env";

loadLocalEnv();

async function main() {
  if (!process.env.DATABASE_URL) {
    console.log(
      "DATABASE_URL is not set. Skipping migration. Local development applies the same SQL to the embedded Postgres on startup.",
    );
    return;
  }
  const { Pool } = await import("pg");
  const { drizzle } = await import("drizzle-orm/node-postgres");
  const { migrate } = await import("drizzle-orm/node-postgres/migrator");
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  try {
    const db = drizzle(pool);
    await migrate(db, { migrationsFolder: path.join(process.cwd(), "drizzle") });
    console.log("Migrations applied.");
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Migration failed.");
  process.exit(1);
});
