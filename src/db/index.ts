import { mkdirSync } from "node:fs";
import path from "node:path";

import type { PgliteDatabase } from "drizzle-orm/pglite";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import { schema } from "@/db/schema";
import { storageRoot } from "@/lib/storage";

export type AppDatabase =
  | PgliteDatabase<typeof schema>
  | NodePgDatabase<typeof schema>;

const globalForDb = globalThis as unknown as {
  sifraDb?: Promise<AppDatabase>;
};

let testDb: AppDatabase | null = null;

export function useTestDatabase(db: AppDatabase | null) {
  testDb = db;
  if (db) globalForDb.sifraDb = Promise.resolve(db);
  else globalForDb.sifraDb = undefined;
}

export async function getDb(): Promise<AppDatabase> {
  if (testDb) return testDb;
  if (!globalForDb.sifraDb) globalForDb.sifraDb = openDatabase();
  return globalForDb.sifraDb;
}

async function openDatabase(): Promise<AppDatabase> {
  if (process.env.DATABASE_URL) {
    const { Pool } = await import("pg");
    const { drizzle } = await import("drizzle-orm/node-postgres");
    const pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: 3,
    });
    return drizzle(pool, { schema });
  }
  if (process.env.VERCEL) {
    throw new Error(
      "DATABASE_URL is required on Vercel. Connect Neon or Vercel Postgres from the Marketplace, then redeploy.",
    );
  }
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const { migrate } = await import("drizzle-orm/pglite/migrator");
  const dataDirectory = path.join(storageRoot(), "pglite");
  mkdirSync(dataDirectory, { recursive: true });
  const client = new PGlite(dataDirectory);
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: path.join(process.cwd(), "drizzle") });
  return db;
}
