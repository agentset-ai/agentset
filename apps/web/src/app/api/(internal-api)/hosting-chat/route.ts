import { createHostingChatRoute } from "@/lib/api/routes/hosting-chat";
import { getSessionForHost } from "@/lib/auth";

export const maxDuration = 300; // agentic runs can take multiple tool-calling steps

/** Start serves the same at src/routes/api/hosting-chat.ts. */
export const POST = createHostingChatRoute({ getSessionForHost });
