import { fromZodError } from "@/lib/api/errors";
import { zod43Message } from "@/lib/api/zod-messages";
import { describe, expect, it } from "vitest";
import { z } from "zod/v4";

const messageOf = (schema: z.ZodType, input: unknown) => {
  const result = schema.safeParse(input);
  if (result.success) throw new Error("expected the input to fail");
  return zod43Message(result.error.issues[0]!);
};

const payload = z.discriminatedUnion("type", [
  z.object({ type: z.literal("TEXT"), text: z.string() }),
  z.object({ type: z.literal("FILE"), fileUrl: z.string() }),
]);

describe("public 422 messages keep zod 4.3 wording", () => {
  it("does not list discriminator values", () => {
    expect(messageOf(payload, { type: "VIDEO" })).toBe("Invalid input");
    expect(
      fromZodError(
        z.object({ payload }).safeParse({ payload: { type: "VIDEO" } }).error!,
      ).error.message,
    ).toBe("invalid_union: payload.type: Invalid input");
  });

  it("states fixed lengths as bounds", () => {
    expect(messageOf(z.string().length(3), "abcd")).toBe(
      "Too big: expected string to have <=3 characters",
    );
    expect(messageOf(z.array(z.string()).length(2), ["a"])).toBe(
      "Too small: expected array to have >=2 items",
    );
  });

  it("calls a non-finite number a number", () => {
    expect(messageOf(z.number(), Infinity)).toBe(
      "Invalid input: expected number, received number",
    );
    expect(messageOf(z.number().int(), -Infinity)).toBe(
      "Invalid input: expected number, received number",
    );
    expect(messageOf(z.number(), "1")).toBe(
      "Invalid input: expected number, received string",
    );
  });

  it("keeps custom and unchanged messages", () => {
    expect(messageOf(z.string().length(3, "three letters"), "ab")).toBe(
      "three letters",
    );
    expect(
      messageOf(
        z.discriminatedUnion("type", payload.options, { error: "bad type" }),
        { type: "VIDEO" },
      ),
    ).toBe("bad type");
    expect(messageOf(z.union([z.string(), z.number()]), true)).toBe(
      "Invalid input",
    );
    expect(messageOf(z.string().max(2), "abc")).toBe(
      "Too big: expected string to have <=2 characters",
    );
  });
});
