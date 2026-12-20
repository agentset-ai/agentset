import { describe, expect, it } from "vitest";
import { createDocument } from "zod-openapi";
import { z } from "zod/v4";

import type { SpecOperation } from "../src/openapi/emitter";
import { contract } from "../src";
import { createOpenApiDocument, specPathOrder } from "../src/openapi";
import { buildPaths, specOperations } from "../src/openapi/emitter";

const item = z.object({ id: z.string() });

interface SearchResponseObject {
  content: {
    "application/json": {
      schema: {
        properties: {
          data: { items: { properties: object; required: string[] } };
        };
      };
    };
  };
}

interface ErrorResponseObject {
  content: {
    "application/json": {
      schema: {
        properties: {
          error: { properties: { code: { enum: string[]; example: string } } };
        };
      };
    };
  };
}

const op = (
  method: string,
  path: `/${string}`,
  extra: Partial<SpecOperation["legacy"]> = {},
  successStatus = 200,
): SpecOperation => ({
  route: {
    method: method as SpecOperation["route"]["method"],
    path,
    operationId: `${method} ${path}`,
    summary: "summary",
    description: "description",
    tags: ["Tag"],
    successStatus,
    successDescription: "ok",
  },
  output: item,
  legacy: { envelope: "data", routeName: `${method} ${path}`, ...extra },
});

const ORDER = ["/b", "/a", "/a/{id}"];

describe("buildPaths", () => {
  it("orders paths by the given order and methods get, post, put, patch, delete", () => {
    const paths = buildPaths(
      [
        op("DELETE", "/a/{id}"),
        op("PATCH", "/a/{id}"),
        op("POST", "/a"),
        op("GET", "/a/{id}"),
        op("GET", "/b"),
        op("GET", "/a"),
        op("PUT", "/a/{id}"),
      ],
      ORDER,
    );

    expect(Object.keys(paths)).toEqual(ORDER);
    expect(Object.keys(paths["/a"]!)).toEqual(["get", "post"]);
    expect(Object.keys(paths["/a/{id}"]!)).toEqual([
      "get",
      "put",
      "patch",
      "delete",
    ]);
  });

  it("leaves hidden operations out", () => {
    const paths = buildPaths(
      [op("PATCH", "/b"), op("PUT", "/b", { hidden: true })],
      ORDER,
    );
    expect(Object.keys(paths["/b"]!)).toEqual(["patch"]);
  });

  it("documents the runtime success status", () => {
    const paths = buildPaths(
      [op("DELETE", "/a"), op("POST", "/a", {}, 201)],
      ORDER,
    );
    expect(Object.keys(paths["/a"]!.delete!.responses)[0]).toBe("200");
    expect(Object.keys(paths["/a"]!.post!.responses)[0]).toBe("201");
    expect(Object.keys(paths["/a"]!.post!.responses)).not.toContain("200");
  });

  it("refuses paths missing from the order and duplicate operations", () => {
    expect(() => buildPaths([op("GET", "/c")], ORDER)).toThrow(
      "/c is missing from the spec path order",
    );
    expect(() => buildPaths([op("GET", "/a"), op("GET", "/a")], ORDER)).toThrow(
      "GET /a is documented twice",
    );
  });

  it("refuses an operation without a documented body", () => {
    expect(() =>
      buildPaths([{ ...op("DELETE", "/a"), output: undefined }], ORDER),
    ).toThrow("documents no response body");
  });

  it("writes operation keys in the legacy order, code samples last", () => {
    const query = z.object({ cursor: z.string().optional() });
    const paths = buildPaths(
      [
        op("GET", "/a", {
          envelope: "paginated",
          query,
          params: [z.string().meta({ param: { in: "path", name: "id" } })],
          extensions: {
            "x-codeSamples": [{ lang: "TypeScript", source: "x" }],
            "x-speakeasy-name-override": "list",
          },
        }),
      ].map((o) => ({ ...o, output: z.object({ data: z.array(item) }) })),
      ORDER,
    );
    const doc = createDocument({
      openapi: "3.1.1",
      info: { title: "t", version: "1" },
      paths,
    });
    const operation = doc.paths!["/a"]!.get!;

    expect(Object.keys(operation)).toEqual([
      "operationId",
      "x-speakeasy-name-override",
      "summary",
      "description",
      "tags",
      "security",
      "x-codeSamples",
      "parameters",
      "responses",
    ]);
    const success = operation.responses?.["200"] as {
      content: { "application/json": { schema: { properties: object } } };
    };
    expect(
      Object.keys(success.content["application/json"].schema.properties),
    ).toEqual(["success", "data", "pagination"]);
  });
});

describe("createOpenApiDocument", () => {
  // the shape of the published JSON
  const doc = JSON.parse(JSON.stringify(createOpenApiDocument())) as {
    paths: Record<string, Record<string, { responses: object }>>;
    components: { responses: Record<string, ErrorResponseObject> };
  };
  const operations = Object.values(doc.paths).flatMap((item) =>
    Object.entries(item),
  );

  it("documents every path of the contract in the spec order", () => {
    const contractPaths = new Set(
      specOperations(contract).map((o) => o.route.path),
    );
    expect(Object.keys(doc.paths)).toEqual(specPathOrder);
    expect(new Set(specPathOrder)).toEqual(contractPaths);
    expect(operations).toHaveLength(23);
  });

  it("documents the 4 deletes as 200 and no PUT alias", () => {
    const deletes = operations.filter(([method]) => method === "delete");
    expect(deletes).toHaveLength(4);
    for (const [, operation] of deletes) {
      expect(Object.keys(operation.responses)[0]).toBe("200");
      expect(operation.responses).not.toHaveProperty("204");
    }
    expect(operations.some(([method]) => method === "put")).toBe(false);
  });

  it("lists every error code of a status, never-sent ones included (B-8)", () => {
    const codes = Object.fromEntries(
      Object.entries(doc.components.responses).map(([status, response]) => [
        status,
        response.content["application/json"].schema.properties.error.properties
          .code,
      ]),
    );
    expect(codes["403"]).toMatchObject({
      enum: ["forbidden", "exceeded_limit"],
      example: "forbidden",
    });
    expect(codes["409"]).toMatchObject({
      enum: ["conflict", "invite_pending"],
      example: "conflict",
    });
    for (const status of ["400", "401", "404", "410", "422", "429", "500"]) {
      expect(codes[status]!.enum, status).toHaveLength(1);
    }
  });

  it("documents search results with an optional score and a rerankScore (B-12)", () => {
    const responses = doc.paths["/v1/namespace/{namespaceId}/search"]!.post!
      .responses as Record<string, SearchResponseObject>;
    const result =
      responses["200"]!.content["application/json"].schema.properties.data
        .items;
    expect(result.required).toEqual(["id"]);
    expect(result.properties).toMatchObject({
      score: { type: "number", minimum: 0, maximum: 1 },
      rerankScore: { type: "number" },
    });
  });
});
