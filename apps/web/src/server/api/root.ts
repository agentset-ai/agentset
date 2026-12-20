import { createTRPCRouter } from "@/server/api/trpc";

import { billingRouter } from "./routers/billing";
import { webhooksRouter } from "./routers/webhooks";

export const appRouter = createTRPCRouter({
  billing: billingRouter,
  webhook: webhooksRouter,
});

// export type definition of API
export type AppRouter = typeof appRouter;
