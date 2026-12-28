import "dotenv/config";
import { defineConfig } from "drizzle-kit";

/**
 * Drizzle Kit configuration.
 * Reads DATABASE_URL from the environment (.env — see .env.example) and
 * falls back to the local default that matches docker-compose.yml.
 * (Replaces the previous hard-coded drizzle.config.json.)
 */
export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dbCredentials: {
    url:
      process.env.DATABASE_URL?.trim() ||
      "postgresql://postgres:postgres@127.0.0.1:5432/app_db",
  },
});
