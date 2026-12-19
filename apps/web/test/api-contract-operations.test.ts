import { describe, expect, it } from "vitest";

import { contract, listProcedures } from "@agentset/api-contract";

import cutover from "./contract/cutover.json";

describe("public API contract", () => {
  it("has a procedure for every operation the golden suite replays", () => {
    const operationIds = listProcedures(contract).map(
      ({ procedure }) => procedure["~orpc"].route.operationId,
    );

    expect(operationIds.sort()).toEqual(Object.keys(cutover).sort());
  });
});
