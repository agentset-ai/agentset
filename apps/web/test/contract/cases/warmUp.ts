import type { OperationCases } from "../types";
import { ignoredBodyCases, namespaceAccessCases, NS } from "./helpers";

const base = { method: "POST", path: `${NS}/warm-up` } as const;

export const warmUp: OperationCases = {
  op: "warmUp",
  cases: [
    { ...base, name: "ok", title: "hints the Turbopuffer cache -> 200" },
    {
      ...base,
      name: "tenant",
      title: "warms the tenant's namespace",
      headers: { "x-tenant-id": "t1" },
    },
    {
      ...base,
      name: "empty-store",
      title:
        "unknown Turbopuffer namespace is fine (US); managed store on EU -> 400",
      path: "/v1/namespace/nsmanaged/warm-up",
    },
    {
      ...base,
      name: "pinecone-unsupported",
      title: "Pinecone -> 400 unsupported",
      path: "/v1/namespace/nspinecone/warm-up",
    },
    ...ignoredBodyCases(base),
    ...namespaceAccessCases("POST", "/warm-up"),
  ],
};
