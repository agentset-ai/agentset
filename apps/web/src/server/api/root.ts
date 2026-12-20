import { createTRPCRouter } from "@/server/api/trpc";

// Every dashboard procedure moved to oRPC (L2-12..L2-14); L2-15 deletes tRPC.
export const appRouter = createTRPCRouter({});

// export type definition of API
export type AppRouter = typeof appRouter;
