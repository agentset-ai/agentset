import { describe, expect, it } from "vitest";

import type { Document } from "@agentset/db/types";
import { DocumentSchema } from "@agentset/api-contract/schemas/document";

import { toDocumentOutput } from "../src/orpc/mappers/document";

const document = (documentProperties: unknown) =>
  ({
    id: "doc1",
    ingestJobId: "job1",
    name: null,
    tenantId: null,
    status: "COMPLETED",
    error: null,
    source: { type: "TEXT", text: "Some text" },
    documentProperties,
    config: null,
    totalChunks: 0,
    totalTokens: 0,
    totalCharacters: 0,
    totalPages: 0,
    createdAt: new Date("2025-01-01T00:00:00.000Z"),
  }) as unknown as Document;

const propertiesOf = (documentProperties: unknown) =>
  DocumentSchema.parse(toDocumentOutput(document(documentProperties)))
    .properties;

describe("toDocumentOutput properties (B-3)", () => {
  it("returns the stored documentProperties", () => {
    expect(propertiesOf({ fileSize: 2048, mimeType: "text/plain" })).toEqual({
      fileSize: 2048,
      mimeType: "text/plain",
    });
  });

  it("fills a missing mimeType with null and drops unknown keys", () => {
    expect(propertiesOf({ fileSize: 10, pages: 3 })).toEqual({
      fileSize: 10,
      mimeType: null,
    });
  });

  it.each([
    ["no properties", null],
    ["a string fileSize", { fileSize: "10", mimeType: "text/plain" }],
    ["no fileSize", { mimeType: "text/plain" }],
    ["not an object", "properties"],
  ])("is null for %s", (_, documentProperties) => {
    expect(propertiesOf(documentProperties)).toBeNull();
  });

  it("keeps documentProperties out of the public shape", () => {
    const output = DocumentSchema.parse(
      toDocumentOutput(document({ fileSize: 1, mimeType: null })),
    );
    expect(output).not.toHaveProperty("documentProperties");
    expect(output).toMatchObject({ id: "doc_doc1", ingestJobId: "job_job1" });
  });
});
