import { createTRPCRouter } from "@/server/api/trpc";

import { billingRouter } from "./routers/billing";
import { documentsRouter } from "./routers/documents";
import { domainsRouter } from "./routers/domains";
import { hostingRouter } from "./routers/hosting";
import { ingestJobRouter } from "./routers/ingest-jobs";
import { uploadsRouter } from "./routers/uploads";
import { webhooksRouter } from "./routers/webhooks";

export const appRouter = createTRPCRouter({
  ingestJob: ingestJobRouter,
  document: documentsRouter,
  upload: uploadsRouter,
  billing: billingRouter,
  hosting: hostingRouter,
  domain: domainsRouter,
  webhook: webhooksRouter,
});

// export type definition of API
export type AppRouter = typeof appRouter;
