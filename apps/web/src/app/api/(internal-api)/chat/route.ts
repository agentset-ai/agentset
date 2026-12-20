import { createChatRoute } from "@/lib/api/routes/chat";
import { getAppSession } from "@/lib/auth";

export const maxDuration = 300; // agentic runs can take multiple tool-calling steps

/** Start serves the same at src/routes/api/chat.ts. */
export const POST = createChatRoute({ getAppSession });
