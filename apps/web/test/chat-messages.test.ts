import { messagesSchema } from "@/schemas/chat";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ZodError } from "zod/v4";

const UI_MESSAGES = [
  { id: "m1", role: "user", parts: [{ type: "text", text: "hello" }] },
];

describe("messagesSchema", () => {
  it.each([undefined, null, {}, "hello", [{ role: "user" }]])(
    "refuses %j with a zod error",
    async (messages) => {
      await expect(messagesSchema.parseAsync(messages)).rejects.toBeInstanceOf(
        ZodError,
      );
    },
  );

  it("accepts UI messages", async () => {
    await expect(messagesSchema.parseAsync(UI_MESSAGES)).resolves.toEqual(
      UI_MESSAGES,
    );
  });
});

describe("hosting chat route", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    for (const path of [
      "@agentset/api/log",
      "@agentset/api/rate-limit",
      "@agentset/api/hosting/visitor",
      "@agentset/db/client",
      "@agentset/engine",
    ]) {
      vi.doUnmock(path);
    }
  });

  it.each([{}, { messages: "hello" }, { messages: [{ role: "user" }] }])(
    "answers 422 for %j without reading the hosting",
    async (body) => {
      vi.resetModules();
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      vi.doMock("@agentset/api/log", () => ({ logRequestError: vi.fn() }));
      vi.doMock("@agentset/api/rate-limit", () => ({ ratelimit: vi.fn() }));
      vi.doMock("@agentset/engine", () => ({}));
      // the hosting lookup (Drizzle, through the visitor service)
      const findHostingForVisitor = vi.fn();
      vi.doMock("@agentset/api/hosting/visitor", () => ({
        findHostingForVisitor,
      }));
      const findFirst = vi.fn();
      vi.doMock("@agentset/db/client", () => ({
        drizzleDb: { query: { hosting: { findFirst } } },
      }));

      const { createHostingChatRoute } =
        await import("@/lib/api/routes/hosting-chat");
      const POST = createHostingChatRoute({ getSessionForHost: vi.fn() });

      const res = await POST(
        new Request(
          "https://docs.example.com/api/hosting-chat?namespaceId=ns_1",
          {
            method: "POST",
            body: JSON.stringify(body),
          },
        ),
      );

      expect(res.status).toBe(422);
      expect(await res.json()).toMatchObject({
        success: false,
        error: { code: "unprocessable_entity" },
      });
      expect(findHostingForVisitor).not.toHaveBeenCalled();
      expect(findFirst).not.toHaveBeenCalled();
    },
  );
});
