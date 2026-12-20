import type { NextRequest } from "next/server";
import { env } from "@/env.server";
import { appRouter } from "@/server/api/root";
import { createTRPCContext } from "@/server/api/trpc";
import { trpcHandlerMethodOptions } from "@/trpc/method-override";
import { fetchRequestHandler } from "@trpc/server/adapters/fetch";

import { logError } from "@agentset/utils";

/**
 * This wraps the `createTRPCContext` helper and provides the required context for the tRPC API when
 * handling a HTTP request (e.g. when you make requests from Client Components).
 */
const createContext = async (req: NextRequest) => {
  return createTRPCContext({
    headers: req.headers,
  });
};

const handler = (req: NextRequest) =>
  fetchRequestHandler({
    endpoint: "/api/trpc",
    req,
    router: appRouter,
    ...trpcHandlerMethodOptions,
    createContext: () => createContext(req),
    onError: ({ path, error }) => {
      // the response only carries a generic message for these
      if (error.code === "INTERNAL_SERVER_ERROR") {
        const message = `tRPC failed on ${path ?? "<no-path>"}`;
        logError(message, error.cause ?? error, { path });
        return;
      }

      if (env.NODE_ENV === "development") {
        console.error(
          `❌ tRPC failed on ${path ?? "<no-path>"}: ${error.message}`,
        );
      }
    },
  });

export { handler as GET, handler as POST };
