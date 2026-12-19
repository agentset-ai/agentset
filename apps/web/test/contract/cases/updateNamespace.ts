import type { ContractCase, OperationCases } from "../types";
import {
  json,
  JSON_HEADERS,
  malformedBodyCases,
  namespaceAccessCases,
  NS,
} from "./helpers";

export const updateNamespaceCases = (
  method: "PATCH" | "PUT",
): ContractCase[] => {
  const base = { method, path: NS, headers: JSON_HEADERS } as const;
  return [
    {
      ...base,
      name: "rename",
      title: "new name -> 200",
      body: json({ name: "Docs v2" }),
    },
    {
      ...base,
      name: "slug-normalized",
      title: "new slug goes through toSlug",
      body: json({ slug: "Docs V2" }),
    },
    { ...base, name: "empty-object", title: "{} -> 200 unchanged", body: "{}" },
    {
      ...base,
      name: "slug-taken",
      title: "slug of another namespace in the org -> 409",
      body: json({ slug: "pinecone" }),
    },
    {
      ...base,
      name: "empty-name",
      title: "empty name -> 422",
      body: json({ name: "" }),
    },
    {
      ...base,
      name: "after-cached-read",
      title: "update after a cached read",
      prime: [{ method: "GET", path: NS }],
      body: json({ name: "Docs v2" }),
    },
    ...malformedBodyCases(base),
    ...namespaceAccessCases(method, "", json({ name: "x" })),
  ];
};

export const updateNamespace: OperationCases = {
  op: "updateNamespace",
  cases: updateNamespaceCases("PATCH"),
};
