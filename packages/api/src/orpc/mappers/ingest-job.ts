import type { IngestJob } from "@agentset/db/types";
import { prefixId } from "@agentset/utils";

import type { Viewer } from "../context";
import { maskSecret } from "../../services/namespaces/mask";
import { hasRole } from "../middleware/role";

/** API keys and session admins see CRAWL request headers; members don't (S-8). */
const seesCrawlHeaders = ({ principal, role }: Viewer) =>
  principal.kind === "apiKey" || hasRole(role ?? "member", "admin");

/** CRAWL `payload.headers` with every value masked; the keys stay. */
export const maskCrawlHeaders = <T>(payload: T): T => {
  if (!payload || typeof payload !== "object") return payload;
  const { type, headers } = payload as { type?: unknown; headers?: unknown };
  if (type !== "CRAWL" || !headers || typeof headers !== "object") {
    return payload;
  }
  return {
    ...payload,
    headers: Object.fromEntries(
      Object.entries(headers).map(([name, value]) => [
        name,
        typeof value === "string" ? maskSecret(value) : value,
      ]),
    ),
  };
};

/** An ingest job as the public procedures return it: prefixed ids, S-8 masking. */
export const toIngestJobOutput = <T extends IngestJob>(
  job: T,
  viewer: Viewer,
): T => {
  const output = {
    ...job,
    id: prefixId(job.id, "job_"),
    namespaceId: prefixId(job.namespaceId, "ns_"),
  };
  return seesCrawlHeaders(viewer)
    ? output
    : { ...output, payload: maskCrawlHeaders(output.payload) };
};
