import type { OperationCases } from "../types";
import { updateNamespaceCases } from "./updateNamespace";

/** Hidden PUT alias of PATCH (B-9): routed, not in the spec. */
export const updateNamespacePut: OperationCases = {
  op: "updateNamespacePut",
  cases: updateNamespaceCases("PUT").filter((c) =>
    [
      "rename",
      "empty-object",
      "slug-taken",
      "malformed-json",
      "empty-name",
    ].includes(c.name),
  ),
};
