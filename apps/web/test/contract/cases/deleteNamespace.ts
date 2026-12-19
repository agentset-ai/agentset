import type { OperationCases } from "../types";
import { ignoredBodyCases, namespaceAccessCases, NS } from "./helpers";

const base = { method: "DELETE", path: NS } as const;

export const deleteNamespace: OperationCases = {
  op: "deleteNamespace",
  cases: [
    {
      ...base,
      name: "ok",
      title: "marks DELETING and queues the job, then answers 500 (B-1)",
      ref: "B-1",
    },
    {
      ...base,
      name: "after-cached-read",
      title: "after a cached read the response parse fails -> 422 (B-1, B-4)",
      ref: "B-1",
      prime: [{ method: "GET", path: NS }],
    },
    {
      ...base,
      name: "prefixed-id",
      title: "ns_-prefixed id",
      path: "/v1/namespace/ns_nspinecone",
    },
    ...ignoredBodyCases(base),
    ...namespaceAccessCases("DELETE", ""),
  ],
};
