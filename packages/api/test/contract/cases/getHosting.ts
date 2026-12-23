import type { OperationCases } from "../types";
import { namespaceAccessCases, NS } from "./helpers";

const base = { method: "GET", path: `${NS}/hosting` } as const;

export const getHosting: OperationCases = {
  op: "getHosting",
  cases: [
    {
      ...base,
      name: "ok",
      title:
        "hosting with domain; null rerank/llm configs come back as defaults",
    },
    {
      ...base,
      name: "not-enabled",
      title: "namespace without hosting -> 404",
      path: "/v1/namespace/nspinecone/hosting",
    },
    ...namespaceAccessCases("GET", "/hosting"),
  ],
};
