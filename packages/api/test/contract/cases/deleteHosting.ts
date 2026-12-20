import type { OperationCases } from "../types";
import { ignoredBodyCases, namespaceAccessCases, NS } from "./helpers";

const base = { method: "DELETE", path: `${NS}/hosting` } as const;

export const deleteHosting: OperationCases = {
  op: "deleteHosting",
  cases: [
    {
      ...base,
      name: "ok",
      title: "deletes hosting + logo, expires the tag, then answers 500 (B-1)",
      ref: "B-1",
    },
    {
      ...base,
      name: "not-enabled",
      title: "namespace without hosting -> 404",
      path: "/v1/namespace/nspinecone/hosting",
    },
    ...ignoredBodyCases(base),
    ...namespaceAccessCases("DELETE", "/hosting"),
  ],
};
