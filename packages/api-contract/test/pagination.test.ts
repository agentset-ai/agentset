import { describe, expect, it } from "vitest";

import { decodeCursor, encodeCursor, isCursor } from "../src/cursor";
import { paginationSchema } from "../src/schemas/pagination";

const createdAt = new Date("2025-01-01T00:00:00.000Z");
const base64 = (text: string) => Buffer.from(text).toString("base64");

describe("cursor", () => {
  it("round-trips id and createdAt", () => {
    const cursor = encodeCursor({ id: "doc_abc", createdAt });
    expect(decodeCursor(cursor)).toEqual({ id: "doc_abc", createdAt });
  });

  it.each([
    ["not base64 of id:time", "garbage"],
    ["no time", base64("doc_abc")],
    ["no id", base64(`:${createdAt.getTime()}`)],
    ["a time that is not a number", base64("doc_abc:soon")],
    ["a time out of the date range", base64("doc_abc:1e20")],
    ["an infinite time", base64("doc_abc:Infinity")],
  ])("rejects %s", (_, cursor) => {
    expect(isCursor(cursor)).toBe(false);
    expect(() => decodeCursor(cursor)).toThrow("Invalid cursor");
  });
});

describe("paginationSchema (B-13)", () => {
  const issues = (input: Record<string, unknown>) =>
    paginationSchema
      .safeParse(input)
      .error?.issues.map(({ code, path, message }) => ({
        code,
        path,
        message,
      }));

  it("rejects a cursor that does not decode", () => {
    expect(issues({ cursor: "garbage" })).toEqual([
      { code: "custom", path: ["cursor"], message: "Invalid cursor" },
    ]);
  });

  it("keeps an empty cursor as the first page", () => {
    expect(paginationSchema.parse({ cursor: "" }).cursor).toBe("");
  });

  it("rejects a non-integer perPage like `.int()` would", () => {
    expect(issues({ perPage: "2.5" })).toEqual([
      {
        code: "invalid_type",
        path: ["perPage"],
        message: "Invalid input: expected int, received number",
      },
    ]);
  });

  it("reports the range first for a fraction out of range", () => {
    expect(issues({ perPage: "0.5" })?.[0]).toMatchObject({
      code: "too_small",
      path: ["perPage"],
    });
  });

  it("accepts integers and the defaults", () => {
    expect(paginationSchema.parse({ perPage: "100" }).perPage).toBe(100);
    expect(paginationSchema.parse({})).toEqual({
      cursorDirection: "forward",
      perPage: 30,
    });
  });
});
