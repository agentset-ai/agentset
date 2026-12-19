import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createSeeder, seedDate } from "@agentset/test-utils";

import type { LegacyApp } from "../harness/legacy";
import { loadLegacyApp, readJson, resetState } from "../harness/legacy";

const KEY = "agentset_paginationkey";

interface Page {
  ids: string[];
  pagination: {
    hasMore: boolean;
    nextCursor: string | null;
    prevCursor: string | null;
  };
}

const decode = (cursor: string | null) =>
  cursor && Buffer.from(cursor, "base64").toString("utf8");

describe("cursor pagination", () => {
  let app: LegacyApp;

  const list = async (resource: "ingest-jobs" | "documents", query: string) => {
    const res = await app.fetch({
      method: "GET",
      path: `/v1/namespace/ns_pagens/${resource}?${query}`,
      headers: { authorization: `Bearer ${KEY}` },
    });
    expect(res.status).toBe(200);
    const json = (await readJson(res)) as unknown as {
      data: { id: string }[];
      pagination: Page["pagination"];
    };
    return {
      ids: json.data.map((row) => row.id),
      pagination: json.pagination,
    } satisfies Page;
  };

  beforeAll(async () => {
    app = await loadLegacyApp("us");
  });
  afterAll(() => app.dispose());

  beforeEach(async () => {
    await resetState();
    const seed = createSeeder();
    await seed.organization({ id: "orgpage" });
    await seed.organizationApiKey({ organizationId: "orgpage", key: KEY });
    await seed.namespace({ id: "pagens", organizationId: "orgpage" });
    // rows 4 and 5 share createdAt: the id breaks the tie
    for (const n of [1, 2, 3, 4, 5, 6, 7]) {
      const createdAt = seedDate(n === 5 ? 4 : n);
      await seed.ingestJob({
        id: `pagejob${n}`,
        namespaceId: "pagens",
        createdAt,
        updatedAt: createdAt,
      });
      await seed.document({
        id: `pagedoc${n}`,
        namespaceId: "pagens",
        ingestJobId: `pagejob${n}`,
        createdAt,
        updatedAt: createdAt,
      });
    }
  });

  it("walks forward newest first and encodes id:createdAt cursors", async () => {
    const page1 = await list("ingest-jobs", "perPage=3");
    expect(page1.ids).toEqual(["job_pagejob7", "job_pagejob6", "job_pagejob5"]);
    expect(page1.pagination.hasMore).toBe(true);
    expect(decode(page1.pagination.nextCursor)).toBe(
      `job_pagejob5:${seedDate(4).getTime()}`,
    );
    expect(decode(page1.pagination.prevCursor)).toBe(
      `job_pagejob7:${seedDate(7).getTime()}`,
    );

    const page2 = await list(
      "ingest-jobs",
      `perPage=3&cursor=${page1.pagination.nextCursor}`,
    );
    expect(page2.ids).toEqual(["job_pagejob4", "job_pagejob3", "job_pagejob2"]);
    expect(page2.pagination.hasMore).toBe(true);

    const page3 = await list(
      "ingest-jobs",
      `perPage=3&cursor=${page2.pagination.nextCursor}`,
    );
    expect(page3.ids).toEqual(["job_pagejob1"]);
    expect(page3.pagination).toMatchObject({
      hasMore: false,
      nextCursor: null,
    });
  });

  it("walks backward to the previous page", async () => {
    const page1 = await list("ingest-jobs", "perPage=3");
    const page2 = await list(
      "ingest-jobs",
      `perPage=3&cursor=${page1.pagination.nextCursor}`,
    );

    const back = await list(
      "ingest-jobs",
      `perPage=3&cursorDirection=backward&cursor=${page2.pagination.prevCursor}`,
    );
    expect(back.ids).toEqual(page1.ids);
    expect(back.pagination.hasMore).toBe(false);
  });

  it("backward with more rows than perPage keeps the far rows (B-7)", async () => {
    const page3 = await list(
      "ingest-jobs",
      `perPage=3&cursor=${Buffer.from(`job_pagejob2:${seedDate(2).getTime()}`).toString("base64")}`,
    );
    expect(page3.ids).toEqual(["job_pagejob1"]);

    const back = await list(
      "ingest-jobs",
      `perPage=3&cursorDirection=backward&cursor=${page3.pagination.prevCursor}`,
    );
    // legacy drops the row next to the cursor (pagejob2) instead of the far
    // one; P2 fixes the row selection (decision register B-7)
    expect(back.ids).toEqual(["job_pagejob5", "job_pagejob4", "job_pagejob3"]);
    expect(back.pagination.hasMore).toBe(true);
  });

  it("pages documents oldest first in both directions", async () => {
    const page1 = await list("documents", "perPage=4&order=asc");
    expect(page1.ids).toEqual([
      "doc_pagedoc1",
      "doc_pagedoc2",
      "doc_pagedoc3",
      "doc_pagedoc4",
    ]);

    const page2 = await list(
      "documents",
      `perPage=4&order=asc&cursor=${page1.pagination.nextCursor}`,
    );
    expect(page2.ids).toEqual(["doc_pagedoc5", "doc_pagedoc6", "doc_pagedoc7"]);
    expect(page2.pagination.nextCursor).toBeNull();

    const back = await list(
      "documents",
      `perPage=4&order=asc&cursorDirection=backward&cursor=${page2.pagination.prevCursor}`,
    );
    expect(back.ids).toEqual(page1.ids);
  });
});
