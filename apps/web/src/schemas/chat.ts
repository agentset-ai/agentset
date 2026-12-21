import { validateUIMessages } from "ai";
import { z } from "zod/v4";

// validateUIMessages throws the AI SDK's own errors; reported as a zod issue,
// a malformed `messages` answers 422 like any other invalid body, not 500.
export const messagesSchema = z.any().transform(async (messages, ctx) => {
  try {
    return await validateUIMessages({ messages });
  } catch {
    ctx.addIssue({ code: "custom", message: "Invalid messages" });
    return z.NEVER;
  }
});
