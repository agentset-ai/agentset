import { createServerFn } from "@tanstack/react-start";
import { z } from "zod/v4";

/**
 * What the hosting page for a `$site` param shows (status ok with the
 * public DTO, login, not-allowed or not-found); loaded fresh on every call.
 * Any string is accepted: one that can't name a hosting (too long, control
 * characters) is not found, never a validation error (a 500, retried).
 */
export const getHostingPage = createServerFn({ method: "GET" })
  .validator(z.object({ site: z.string() }))
  .handler(async ({ data }) => {
    const { loadHostingPage } = await import("./hosting.server");
    return loadHostingPage(data.site);
  });
