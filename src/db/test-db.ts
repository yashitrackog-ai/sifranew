import path from "node:path";

import { schema } from "@/db/schema";

export async function createTestDatabase() {
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const { migrate } = await import("drizzle-orm/pglite/migrator");
  const client = new PGlite();
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: path.join(process.cwd(), "drizzle") });
  return {
    db,
    close: async () => {
      await client.close();
    },
  };
}
