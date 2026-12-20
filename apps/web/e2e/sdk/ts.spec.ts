/**
 * TS SDK compat: `agentset@1.9.1` (exact pin) against both public API
 * mounts. Every case runs on a fresh org (sdkWorld). Cases listed in
 * expected-failures.json run as `test.fail`: once one passes, the run fails
 * until the entry is removed.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { Agentset, NotFoundError, UnauthorizedError } from "agentset";

import type { SdkWorld } from "./support";
import { fakes } from "../fakes/client";
import { SDK_BASE_URLS } from "../support/config";
import { expect, test } from "../support/fixtures";
import { getPool, uid } from "../support/world";
import {
  expectedFailures,
  newNamespaceBody,
  sdkFetch,
  sdkWorld,
} from "./support";

const EXPECTED = expectedFailures("ts");
const caseIds = new Set<string>();

interface CaseContext {
  sdk: Agentset;
  world: SdkWorld;
  baseUrl: string;
}

const MOUNTS = [
  { name: "api host", baseUrl: SDK_BASE_URLS.apiHost },
  { name: "app host /api", baseUrl: SDK_BASE_URLS.appHost },
] as const;

const CASES: [id: string, run: (ctx: CaseContext) => Promise<void>][] = [
  [
    "namespaces.list",
    async ({ sdk, world }) => {
      const list = await sdk.namespaces.list();
      expect(list.map((ns) => ns.id)).toContain(world.namespaces.main);
    },
  ],
  [
    "namespaces.create",
    async ({ sdk, world }) => {
      const slug = `sdk-${uid()}`;
      const created = await sdk.namespaces.create(newNamespaceBody(slug));
      expect(created.id).toMatch(/^ns_/);
      expect(created).toMatchObject({
        slug,
        organizationId: world.organizationId,
      });
    },
  ],
  [
    "namespaces.get",
    async ({ sdk, world }) => {
      const ns = await sdk.namespaces.get(world.namespaces.get);
      expect(ns).toMatchObject({ id: world.namespaces.get, name: "SDK get" });
    },
  ],
  [
    "namespaces.update",
    async ({ sdk, world }) => {
      const ns = await sdk.namespaces.update(world.namespaces.update, {
        name: "Renamed by SDK",
      });
      expect(ns).toMatchObject({
        id: world.namespaces.update,
        name: "Renamed by SDK",
      });
    },
  ],
  [
    "namespaces.delete",
    async ({ sdk, world }) => {
      await sdk.namespaces.delete(world.namespaces.delete);
    },
  ],
  [
    "namespace.warmUp",
    async ({ sdk, world }) => {
      const warm = await sdk.namespace(world.namespaces.main).warmUp();
      expect(warm).toEqual({ status: true });
    },
  ],
  [
    "namespace.search",
    async ({ sdk, world }) => {
      const results = await sdk
        .namespace(world.namespaces.main)
        .search(world.searchQuery, { rerank: false });
      expect(results.length).toBeGreaterThan(0);
      expect(results[0]).toMatchObject({ id: expect.any(String) });
      expect(typeof results[0]!.score).toBe("number");
    },
  ],
  [
    "namespace.search.keyword",
    async ({ sdk, world }) => {
      const results = await sdk
        .namespace(world.namespaces.main)
        .search(world.keywordQuery, { mode: "keyword", rerank: false });
      expect(results.map((r) => r.text)).toEqual([
        "Hosting a chat page on a custom domain",
      ]);
    },
  ],
  [
    "ingestion.all",
    async ({ sdk, world }) => {
      const { jobs, pagination } = await sdk
        .namespace(world.namespaces.main)
        .ingestion.all();
      expect(jobs.map((j) => j.id)).toContain(world.jobs.done);
      expect(pagination).toBeDefined();
    },
  ],
  [
    "ingestion.all.statuses",
    async ({ sdk, world }) => {
      const { jobs } = await sdk
        .namespace(world.namespaces.main)
        .ingestion.all({ statuses: ["COMPLETED", "FAILED"] });
      const ids = jobs.map((j) => j.id);
      expect(ids).toContain(world.jobs.done);
      expect(ids).toContain(world.jobs.failed);
    },
  ],
  [
    "ingestion.create",
    async ({ sdk, world }) => {
      const job = await sdk.namespace(world.namespaces.main).ingestion.create({
        name: "SDK job",
        payload: { type: "TEXT", text: "Created through the TS SDK" },
      });
      expect(job.id).toMatch(/^job_/);
      expect(job).toMatchObject({ name: "SDK job", status: "QUEUED" });
    },
  ],
  [
    "ingestion.get",
    async ({ sdk, world }) => {
      const job = await sdk
        .namespace(world.namespaces.main)
        .ingestion.get(world.jobs.done);
      expect(job).toMatchObject({ id: world.jobs.done, status: "COMPLETED" });
    },
  ],
  [
    "ingestion.delete",
    async ({ sdk, world }) => {
      await sdk
        .namespace(world.namespaces.main)
        .ingestion.delete(world.jobs.delete);
    },
  ],
  [
    "ingestion.reIngest",
    async ({ sdk, world }) => {
      const job = await sdk
        .namespace(world.namespaces.main)
        .ingestion.reIngest(world.jobs.done);
      expect(job).toEqual({ id: world.jobs.done });
    },
  ],
  [
    "documents.all",
    async ({ sdk, world }) => {
      const { documents } = await sdk
        .namespace(world.namespaces.main)
        .documents.all();
      expect(documents.map((d) => d.id)).toContain(world.documents.done);
    },
  ],
  [
    "documents.get",
    async ({ sdk, world }) => {
      const doc = await sdk
        .namespace(world.namespaces.main)
        .documents.get(world.documents.done);
      expect(doc).toMatchObject({
        id: world.documents.done,
        status: "COMPLETED",
      });
    },
  ],
  [
    "documents.get.properties",
    async ({ sdk, world }) => {
      const doc = await sdk
        .namespace(world.namespaces.main)
        .documents.get(world.documents.file);
      expect(doc.properties).toEqual(world.fileProperties);
    },
  ],
  [
    "documents.delete",
    async ({ sdk, world }) => {
      await sdk
        .namespace(world.namespaces.main)
        .documents.delete(world.documents.delete);
    },
  ],
  [
    "documents.getChunksDownloadUrl",
    async ({ sdk, world }) => {
      const { url } = await sdk
        .namespace(world.namespaces.main)
        .documents.getChunksDownloadUrl(world.documents.done);
      expect(url).toMatch(/^https:\/\/.*chunks\.json/);
    },
  ],
  [
    "documents.getFileDownloadUrl",
    async ({ sdk, world }) => {
      const { url } = await sdk
        .namespace(world.namespaces.main)
        .documents.getFileDownloadUrl(world.documents.file);
      expect(url).toMatch(/^https:\/\/.*guide\.pdf/);
    },
  ],
  [
    "uploads.create",
    async ({ sdk, world }) => {
      const upload = await sdk.namespace(world.namespaces.main).uploads.create({
        fileName: "notes.txt",
        contentType: "text/plain",
        fileSize: 12,
      });
      expect(upload.url).toMatch(/^https:\/\//);
      expect(upload.key).toMatch(/\/notes-\w+\.txt$/);
    },
  ],
  [
    "uploads.createBatch",
    async ({ sdk, world }) => {
      const uploads = await sdk
        .namespace(world.namespaces.main)
        .uploads.createBatch({
          files: [
            { fileName: "a.txt", contentType: "text/plain", fileSize: 1 },
            { fileName: "b.txt", contentType: "text/plain", fileSize: 1 },
          ],
        });
      expect(uploads).toHaveLength(2);
    },
  ],
  [
    "uploads.upload",
    async ({ sdk, world }) => {
      const file = new File(["hello from the SDK"], "hello.txt", {
        type: "text/plain",
      });
      const { key } = await sdk
        .namespace(world.namespaces.main)
        .uploads.upload({ file, contentType: "text/plain" });
      const stored = await fakes.s3(key);
      expect(stored.map((o) => o.key)).toEqual([key]);
    },
  ],
  [
    "hosting.enable",
    async ({ sdk, world }) => {
      const hosting = await sdk
        .namespace(world.namespaces.main)
        .hosting.enable();
      expect(hosting).toMatchObject({ namespaceId: world.namespaces.main });
    },
  ],
  [
    "hosting.get",
    async ({ sdk, world }) => {
      const hosting = await sdk
        .namespace(world.namespaces.hosted)
        .hosting.get();
      expect(hosting).toMatchObject({ namespaceId: world.namespaces.hosted });
    },
  ],
  [
    "hosting.update",
    async ({ sdk, world }) => {
      const hosting = await sdk
        .namespace(world.namespaces.hosted)
        .hosting.update({ title: "Updated by SDK" });
      expect(hosting).toMatchObject({ title: "Updated by SDK" });
    },
  ],
  [
    "hosting.delete",
    async ({ sdk, world }) => {
      await sdk.namespace(world.namespaces.hostingDelete).hosting.delete();
    },
  ],
  [
    "errors.unauthorized",
    async ({ baseUrl }) => {
      const sdk = new Agentset({
        apiKey: "agentset_not_a_key",
        baseUrl,
        fetcher: sdkFetch,
      });
      await expect(sdk.namespaces.list()).rejects.toBeInstanceOf(
        UnauthorizedError,
      );
    },
  ],
  [
    "errors.not_found",
    async ({ sdk, world }) => {
      await expect(
        sdk.namespace(world.namespaces.main).documents.get("doc_missing"),
      ).rejects.toBeInstanceOf(NotFoundError);
    },
  ],
];

test("TS SDK under test is agentset@1.9.1 @api", () => {
  const manifest = createRequire(import.meta.url).resolve(
    "agentset/package.json",
  );
  const { version } = JSON.parse(readFileSync(manifest, "utf8")) as {
    version: string;
  };
  expect(version).toBe("1.9.1");
});

test("expected TS failures name existing cases @api", () => {
  for (const [id] of CASES) caseIds.add(id);
  expect(Object.keys(EXPECTED).filter((id) => !caseIds.has(id))).toEqual([]);
});

for (const mount of MOUNTS) {
  test.describe(`agentset@1.9.1 via ${mount.name} @api`, () => {
    for (const [id, run] of CASES) {
      test(id, async () => {
        const reason = EXPECTED[id];
        test.fail(reason !== undefined, reason);
        const world = await sdkWorld(getPool());
        const sdk = new Agentset({
          apiKey: world.apiKey,
          baseUrl: mount.baseUrl,
          fetcher: sdkFetch,
        });
        await run({ sdk, world, baseUrl: mount.baseUrl });
      });
    }
  });
}
