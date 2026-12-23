import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const src = fileURLToPath(new URL("../../src", import.meta.url));

const sourceFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(entry.name) ? [path] : [];
  });

describe("the e2e-only server function (src/lib/start/ping.ts)", () => {
  // a build registers every server function it compiles: any other import
  // would put it in production builds
  it("is imported only behind VITE_E2E", () => {
    const importers = sourceFiles(src).flatMap((file) =>
      readFileSync(file, "utf8")
        .split("\n")
        .filter((line) => /["'][^"']*\/ping(?:\.ts)?["']/.test(line))
        .map((line) => [file.slice(src.length), line.trim()]),
    );
    expect(importers).toEqual([
      [
        "/routes/__root.tsx",
        'if (import.meta.env.VITE_E2E === "1") void import("@/lib/start/ping");',
      ],
    ]);
  });
});
