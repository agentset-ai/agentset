import { describe, expect, it } from "vitest";
import { z } from "zod/v4";

import type { ContractMeta, LegacyMeta } from "../src";
import { contract, getLegacy, listProcedures } from "../src";

const procedures = listProcedures(contract).map(({ path, procedure }) => {
  const def = procedure["~orpc"];
  return {
    key: path.join("."),
    route: def.route,
    input: def.inputSchema as z.ZodObject | undefined,
    output: def.outputSchema as z.ZodType | undefined,
    legacy: getLegacy(procedure) as LegacyMeta,
    minRole: (def.meta as ContractMeta).minRole,
  };
});

const visible = procedures.filter((p) => !p.legacy.hidden);
const hidden = procedures.filter((p) => p.legacy.hidden);

const pathParams = (path = "") =>
  [...path.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!);

const DELETES = [
  "deleteNamespace",
  "deleteIngestJob",
  "deleteDocument",
  "deleteHosting",
];

describe("public contract", () => {
  it("has the 23 documented operations and the 2 hidden PUT aliases", () => {
    expect(procedures).toHaveLength(25);
    expect(visible).toHaveLength(23);
    expect(hidden.map((p) => p.key)).toEqual([
      "namespaces.updatePut",
      "hosting.updatePut",
    ]);
    for (const p of procedures) expect(p.legacy).toBeDefined();
  });

  it("gives every operation a unique operationId and method + path", () => {
    const ids = procedures.map((p) => p.route.operationId);
    expect(new Set(ids).size).toBe(25);
    const routes = procedures.map((p) => `${p.route.method} ${p.route.path}`);
    expect(new Set(routes).size).toBe(25);
    for (const p of procedures) {
      expect(p.route.method).toBeDefined();
      expect(p.route.path).toMatch(/^\/v1\/namespace/);
      expect(p.route.successStatus).toBeDefined();
      expect(p.route.tags).toHaveLength(1);
    }
  });

  it("sends a different status than it documents only on the 4 deletes", () => {
    const differs = procedures.filter(
      (p) =>
        p.legacy.specSuccessStatus !== undefined &&
        p.legacy.specSuccessStatus !== p.route.successStatus,
    );
    expect(differs.map((p) => p.route.operationId).sort()).toEqual(
      [...DELETES].sort(),
    );
    for (const p of differs) {
      expect(p.route.method).toBe("DELETE");
      expect(p.route.successStatus).toBe(200);
      expect(p.legacy.specSuccessStatus).toBe(204);
    }
  });

  it("never answers a 2xx without a body", () => {
    for (const p of procedures) {
      expect(["data", "paginated"]).toContain(p.legacy.envelope);
      // a documented or validated payload, never both
      expect(!!p.output !== !!p.legacy.specData, p.key).toBe(true);
      expect(p.output ?? p.legacy.specData).not.toBeInstanceOf(z.ZodVoid);
    }
  });

  it("returns { data, pagination } from paginated procedures", () => {
    const paginated = procedures.filter(
      (p) => p.legacy.envelope === "paginated",
    );
    expect(paginated.map((p) => p.key)).toEqual([
      "ingestJobs.list",
      "documents.list",
    ]);
    for (const p of paginated) {
      const shape = (p.output as z.ZodObject).shape;
      expect(Object.keys(shape)).toEqual(["data", "pagination"]);
      expect(shape.data).toBeInstanceOf(z.ZodArray);
    }
  });

  it("keeps the legacy analytics route names", () => {
    for (const p of visible) {
      const nextPath = p.route.path!.replace(/\{(\w+)\}/g, "[$1]");
      expect(p.legacy.routeName).toBe(`${p.route.method} ${nextPath}`);
    }
  });

  it("validates the documented body or query plus the path params", () => {
    for (const p of procedures) {
      const params = pathParams(p.route.path);
      const source = p.legacy.query ?? p.legacy.body;
      if (p.route.method === "GET") expect(p.legacy.body).toBeUndefined();
      else expect(p.legacy.query).toBeUndefined();

      if (!p.input) {
        expect(params, p.key).toEqual([]);
        expect(source, p.key).toBeUndefined();
        continue;
      }
      const shape = p.input.shape;
      const fields = Object.keys(shape).filter((k) => !params.includes(k));
      expect(Object.keys(shape), p.key).toEqual(expect.arrayContaining(params));
      expect(fields, p.key).toEqual(Object.keys(source?.shape ?? {}));
      // same instances: what is validated is what is documented
      for (const field of fields) {
        expect(shape[field], `${p.key}.${field}`).toBe(source!.shape[field]);
      }
    }
  });

  it("keeps the object-level checks of a body in the input", () => {
    const search = contract.search.execute["~orpc"].inputSchema!;
    const result = search.safeParse({
      namespaceId: "ns_1",
      query: "q",
      topK: 5,
      rerankLimit: 10,
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toBe(
      "rerankLimit cannot be larger than topK",
    );
  });

  it("routes each hidden PUT alias like its PATCH route", () => {
    const byKey = (key: string) => procedures.find((p) => p.key === key)!;
    for (const [put, patch] of [
      ["namespaces.updatePut", "namespaces.update"],
      ["hosting.updatePut", "hosting.update"],
    ] as const) {
      const a = byKey(put);
      const b = byKey(patch);
      expect(a.route).toEqual({
        ...b.route,
        method: "PUT",
        operationId: `${b.route.operationId}Put`,
      });
      expect(a.legacy).toEqual({ ...b.legacy, hidden: true });
      expect(a.minRole).toBe(b.minRole);
      expect(a.input).toBe(b.input);
      expect(a.output).toBe(b.output);
    }
  });

  it("asks session callers for admin on namespace and hosting writes only", () => {
    const admin = procedures.filter((p) => p.minRole === "admin");
    expect(admin.map((p) => p.key).sort()).toEqual(
      [
        "namespaces.create",
        "namespaces.update",
        "namespaces.updatePut",
        "namespaces.delete",
        "hosting.enable",
        "hosting.update",
        "hosting.updatePut",
        "hosting.delete",
      ].sort(),
    );
    for (const p of procedures) {
      expect([p.key, p.minRole]).toEqual([
        p.key,
        admin.includes(p) ? "admin" : undefined,
      ]);
    }
  });

  it("runs the quota checks before the body only where legacy does", () => {
    const checks = Object.fromEntries(
      procedures
        .filter((p) => p.legacy.preValidation)
        .map((p) => [p.key, p.legacy.preValidation]),
    );
    expect(checks).toEqual({
      "ingestJobs.create": ["freePagesQuota"],
      "search.execute": ["searchQuota"],
    });
  });
});
