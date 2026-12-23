import type { OperationCases } from "../types";
import { updateHostingCases } from "./updateHosting";

/** Hidden PUT alias of PATCH (B-9): routed, not in the spec. */
export const updateHostingPut: OperationCases = {
  op: "updateHostingPut",
  cases: updateHostingCases("PUT").filter((c) =>
    [
      "title-search",
      "empty-object",
      "top-k-zero",
      "malformed-json",
      "not-enabled",
    ].includes(c.name),
  ),
};
