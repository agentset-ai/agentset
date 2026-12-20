import { createChatRoute } from "@/lib/api/routes/chat";
import { getAppSession } from "@/lib/start/auth";
import { methodHandlers } from "@/lib/start/server-routes";
import { createFileRoute } from "@tanstack/react-router";

const chat = createChatRoute({ getAppSession });

/** The playground chat (lib/api/routes/chat.ts), an unbuffered SSE stream. */
export const Route = createFileRoute("/api/chat")({
  server: {
    handlers: methodHandlers({ POST: ({ request }) => chat(request) }),
  },
});
