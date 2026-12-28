import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

/**
 * Database connection (Postgres via Drizzle).
 *
 * Portable outside Arena: DATABASE_URL is read from the environment
 * (see .env.example). If it is not set we fall back to the local default
 * that matches docker-compose.yml / drizzle.config.ts instead of throwing
 * at import time — the previous version crashed every API route on boot
 * whenever DATABASE_URL was missing.
 *
 * The game itself never depends on the database being reachable: the
 * TikTok queue is in-memory (src/server/tiktok/manager.ts) and all DB
 * writes are best-effort. A missing/unreachable Postgres only disables
 * license-history persistence, it does not stop the game from running.
 */
const DEFAULT_DATABASE_URL = "postgresql://postgres:postgres@127.0.0.1:5432/app_db";

const databaseUrl = process.env.DATABASE_URL?.trim() || DEFAULT_DATABASE_URL;

if (!process.env.DATABASE_URL?.trim()) {
  console.warn(
    "[db] DATABASE_URL is not set; using local default " +
      DEFAULT_DATABASE_URL +
      ". Copy .env.example to .env to configure. The game runs without a " +
      "database (in-memory queue); only license history/persistence needs Postgres.",
  );
}

const globalForDb = globalThis as typeof globalThis & {
  __dlcPostgresPool?: Pool;
  // legacy name from the Arena template, kept so a hot-reloaded dev server reuses its pool
  __arenaNextJsPostgresqlPool?: Pool;
};

export const pool =
  globalForDb.__dlcPostgresPool ??
  globalForDb.__arenaNextJsPostgresqlPool ??
  new Pool({
    connectionString: databaseUrl,
  });

if (process.env.NODE_ENV !== "production") {
  globalForDb.__dlcPostgresPool = pool;
}

export const db = drizzle(pool);

/** True when DATABASE_URL was explicitly provided via the environment. */
export const databaseConfigured = !!process.env.DATABASE_URL?.trim();
