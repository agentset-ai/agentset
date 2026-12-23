// drizzle-kit 1.0.0-rc.6. `generate` and `check` (bun run db:check) never
// connect to a database: they compare src/schema/schema.ts with
// drizzle/*/snapshot.json. Credentials are only read by `studio`, `pull` and
// `push --explain`; never `push` against a shared database. Deploy-time
// migrations run scripts/migrate.ts (same pg Pool + Supabase CA), not
// drizzle-kit.
import { defineConfig } from "drizzle-kit";

const url =
  process.env.DIRECT_URL ??
  process.env.DATABASE_URL ??
  "postgresql://localhost:5432/agentset";

export default defineConfig({
  dialect: "postgresql",
  // tables + enums only; relations.ts is runtime-only
  schema: "./src/schema/schema.ts",
  out: "./drizzle",
  // v1 default is "*", which would pull Supabase's auth/storage/realtime
  schemaFilter: ["public"],
  // Prisma's history table (production keeps it) stays out of every diff
  tablesFilter: ["!_prisma_migrations"],
  // the defaults, stated: scripts read this table
  migrations: { schema: "drizzle", table: "__drizzle_migrations" },
  dbCredentials: { url },
  verbose: true,
});
