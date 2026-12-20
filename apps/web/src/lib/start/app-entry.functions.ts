import type { QueryClient } from "@tanstack/react-query";
import { redirect } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod/v4";

const AppEntryPath = z.enum(["/", "/login", "dashboard"]);

export type AppEntryPath = z.infer<typeof AppEntryPath>;

/**
 * Where a client navigation to `/`, `/login` or a dashboard page goes
 * instead, decided on the server with the request's session (page loads
 * get the same from the request middleware): `{ location: null }` renders.
 */
export const getAppEntry = createServerFn({ method: "GET" })
  .validator(z.object({ path: AppEntryPath }))
  .handler(async ({ data }) => {
    const { resolveClientEntry } = await import("./app-entry.server");
    return resolveClientEntry(data.path);
  });

const DASHBOARD_ENTRY = ["app-entry", "dashboard"] as const;

/**
 * Runs in the `beforeLoad` of `/` and `/login` on client navigations:
 * after these the dashboard asks again (a sign-out ends on one of them).
 */
export const enterApp = async (
  queryClient: QueryClient,
  path: Exclude<AppEntryPath, "dashboard">,
) => {
  const { location } = await getAppEntry({ data: { path } });
  queryClient.removeQueries({ queryKey: DASHBOARD_ENTRY });
  if (location) {
    // eslint-disable-next-line @typescript-eslint/only-throw-error -- the router catches its own redirects
    throw redirect({ href: location });
  }
};

/**
 * The dashboard's `beforeLoad` (N2): every navigation into it checks the
 * session, answered from the query cache for 30 s.
 */
export const enterDashboard = async (queryClient: QueryClient) => {
  const { location } = await queryClient.fetchQuery({
    queryKey: DASHBOARD_ENTRY,
    queryFn: () => getAppEntry({ data: { path: "dashboard" } }),
    staleTime: 30_000,
  });
  if (location) {
    // eslint-disable-next-line @typescript-eslint/only-throw-error -- the router catches its own redirects
    throw redirect({ href: location });
  }
};
