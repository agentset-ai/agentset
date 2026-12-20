import { createTRPCRouter } from "@/server/api/trpc";

import { documentsRouter } from "./routers/documents";
import { domainsRouter } from "./routers/domains";
import { hostingRouter } from "./routers/hosting";
import { ingestJobRouter } from "./routers/ingest-jobs";
import { uploadsRouter } from "./routers/uploads";

export const appRouter = createTRPCRouter({
  ingestJob: ingestJobRouter,
  document: documentsRouter,
  upload: uploadsRouter,
  hosting: hostingRouter,
  domain: domainsRouter,
});

// export type definition of API
export type AppRouter = typeof appRouter;
