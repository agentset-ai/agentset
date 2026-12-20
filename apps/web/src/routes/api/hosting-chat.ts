import { createHostingChatRoute } from "@/lib/api/routes/hosting-chat";
import { getSessionForHost } from "@/lib/start/auth";
import { methodHandlers } from "@/lib/start/server-routes";
import { createFileRoute } from "@tanstack/react-router";

const hostingChat = createHostingChatRoute({ getSessionForHost });

/** A hosting's chat on any host (lib/api/routes/hosting-chat.ts), SSE. */
export const Route = createFileRoute("/api/hosting-chat")({
  server: {
    handlers: methodHandlers({ POST: ({ request }) => hostingChat(request) }),
  },
});
