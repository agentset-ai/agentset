import type { FetchHandler } from "./fetch";
import { json } from "./fetch";
import { globalSlot } from "./state";

/** Tinybird Events + Pipes API: ingested rows are kept per data source. */
export const tinybirdFake = globalSlot("tinybird", () => ({
  events: [] as { datasource: string; row: unknown }[],
  pipes: new Map<string, unknown[]>(),
  reset() {
    this.events = [];
    this.pipes.clear();
  },
}));

export const tinybirdHandler = (
  host = "tinybird.agentset.invalid",
): FetchHandler => ({
  host,
  handle: async (request) => {
    const url = new URL(request.url);
    if (url.pathname === "/v0/events" && request.method === "POST") {
      const datasource = url.searchParams.get("name") ?? "";
      const text = await request.text();
      const rows = text
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line) as unknown);
      for (const row of rows) tinybirdFake.events.push({ datasource, row });
      return json({ successful_rows: rows.length, quarantined_rows: 0 }, 202);
    }
    const pipe = /^\/v0\/pipes\/([^/]+)\.json$/.exec(url.pathname);
    if (pipe) {
      const data = tinybirdFake.pipes.get(pipe[1]!) ?? [];
      return json({
        meta: [],
        data,
        rows: data.length,
        statistics: { elapsed: 0, rows_read: 0, bytes_read: 0 },
      });
    }
    return json({ error: "not found" }, 404);
  },
});
