import type { OperationCases } from "../types";
import { namespaceAccessCases, NS } from "./helpers";

const base = { method: "GET", path: NS } as const;

export const getNamespace: OperationCases = {
  op: "getNamespace",
  cases: [
    { ...base, name: "ok", title: "raw namespace id, cache miss -> 200" },
    {
      ...base,
      name: "prefixed-id",
      title: "ns_-prefixed id",
      path: "/v1/namespace/ns_nsdocs",
    },
    {
      ...base,
      name: "cache-hit",
      title: "second read within the cache window -> 422 (B-4)",
      ref: "B-4",
      prime: [base],
    },
    {
      ...base,
      name: "own-store-config",
      title: "namespace on its own Pinecone index",
      path: "/v1/namespace/nspinecone",
    },
    {
      ...base,
      name: "empty-id",
      title: "id that is only the prefix -> 400",
      path: "/v1/namespace/ns_",
    },
    ...namespaceAccessCases("GET", ""),
  ],
};
