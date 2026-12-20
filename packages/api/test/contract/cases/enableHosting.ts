import type { OperationCases } from "../types";
import {
  ignoredBodyCases,
  JSON_HEADERS,
  namespaceAccessCases,
} from "./helpers";

const base = {
  method: "POST",
  path: "/v1/namespace/nspinecone/hosting",
} as const;

export const enableHosting: OperationCases = {
  op: "enableHosting",
  cases: [
    {
      ...base,
      name: "ok",
      title: "creates hosting, slug <ns slug>-<nanoid> -> 201",
    },
    {
      ...base,
      name: "empty-object-body",
      title: "TS SDK sends {} -> ignored",
      headers: JSON_HEADERS,
      body: "{}",
    },
    {
      ...base,
      name: "already-enabled",
      title: "hosting exists -> 409",
      path: "/v1/namespace/nsdocs/hosting",
    },
    ...ignoredBodyCases(base),
    ...namespaceAccessCases("POST", "/hosting"),
  ],
};
