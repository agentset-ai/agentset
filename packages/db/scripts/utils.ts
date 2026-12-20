import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { pgCause } from "../src/drizzle/errors";

export const PRISMA_MIGRATIONS_DIR = fileURLToPath(
  new URL("../prisma/migrations", import.meta.url),
);
export const DRIZZLE_MIGRATIONS_DIR = fileURLToPath(
  new URL("../drizzle", import.meta.url),
);

/** Migration folder names (`<14-digit timestamp>_<name>`), sorted. */
export const migrationFolders = (dir: string) =>
  readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && /^\d{14}_\w+$/.test(entry.name))
    .map((entry) => entry.name)
    .sort();

/** A failure whose message is safe to print anywhere. */
export class ScriptError extends Error {}

/**
 * Error class and SQLSTATE/errno code. Messages only for ScriptError and
 * outside CI: Actions logs are public and driver messages can name the host.
 */
export const errorSummary = (error: unknown) => {
  if (error instanceof ScriptError) return error.message;
  const parts = [error instanceof Error ? error.constructor.name : "error"];
  const code = pgCause(error)?.code;
  if (code) parts.push(`code ${code}`);
  if (!process.env.CI && error instanceof Error) parts.push(error.message);
  return parts.join(", ");
};
