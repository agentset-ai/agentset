import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const webRoot = fileURLToPath(new URL("../../", import.meta.url));
const read = (file: string) => readFileSync(`${webRoot}${file}`, "utf8");

interface Task {
  env?: string[];
  passThroughEnv?: string[];
}

const task = (JSON.parse(read("turbo.json")) as { tasks: Record<string, Task> })
  .tasks["build:start"]!;

/** In the task's hash: a cached build is reused only when it is unchanged. */
const hashed = (name: string) =>
  (task.env ?? []).some((entry) =>
    entry.endsWith("*") ? name.startsWith(entry.slice(0, -1)) : entry === name,
  );

describe("turbo build:start env", () => {
  it("hashes what the build config reads", () => {
    const reads = new Set(
      [
        ...`${read("vite.config.ts")}\n${read("start-build.ts")}`.matchAll(
          /\benv\.([A-Z][A-Z0-9_]*)/g,
        ),
      ].map((match) => match[1]!),
    );
    // the dev server's port
    reads.delete("PORT");
    expect(reads.size).toBeGreaterThan(2);
    expect([...reads].filter((name) => !hashed(name))).toEqual([]);
  });

  // Nitro's vercel preset writes the deployment id and skew protection
  // into the output: a cached build must not carry another deployment's
  it.each([
    "VERCEL",
    "VERCEL_DEPLOYMENT_ID",
    "VERCEL_SKEW_PROTECTION_ENABLED",
    "NITRO_PRESET",
    "VITE_E2E",
    "NEXT_PUBLIC_DEPLOYMENT_REGION",
  ])("hashes %s", (name) => {
    expect(hashed(name)).toBe(true);
  });

  it("passes nothing through unhashed", () => {
    expect(task.passThroughEnv).toBeUndefined();
  });
});
