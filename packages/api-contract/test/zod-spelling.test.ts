import { describe, expect, it } from "vitest";
import { createDocument } from "zod-openapi";
import { z } from "zod/v4";

import {
  keepZod43Spelling,
  stripSpellingMarkers,
} from "../src/openapi/zod-spelling";

const render = (schema: z.ZodType) => {
  const document = createDocument(
    {
      openapi: "3.1.1",
      info: { title: "t", version: "1" },
      components: { schemas: { S: schema } },
    },
    { override: keepZod43Spelling },
  );
  return stripSpellingMarkers(document).components?.schemas?.S;
};

describe("openapi spec keeps zod 4.3 spelling", () => {
  it("renders nullables as anyOf", () => {
    expect(
      render(
        z.object({
          name: z.string().nullable().describe("Name."),
          size: z.number().nullable(),
        }),
      ),
    ).toEqual({
      type: "object",
      properties: {
        name: {
          anyOf: [{ type: "string" }, { type: "null" }],
          description: "Name.",
        },
        size: { anyOf: [{ type: "number" }, { type: "null" }] },
      },
      required: ["name", "size"],
      additionalProperties: false,
    });
  });

  it("keeps the email pattern text", () => {
    expect(render(z.email())).toEqual({
      type: "string",
      format: "email",
      pattern:
        "^(?!\\.)(?!.*\\.\\.)([A-Za-z0-9_'+\\-\\.]*)[A-Za-z0-9_+-]@([A-Za-z0-9][A-Za-z0-9\\-]*\\.)+[A-Za-z]{2,}$",
    });
  });

  it("leaves no markers behind", () => {
    expect(
      JSON.stringify(render(z.union([z.string(), z.null()]))),
    ).not.toContain("x-agentset");
  });
});
