import { createServerFn } from "@tanstack/react-start";
import { z } from "zod/v4";

/**
 * What the hosting page for a `$site` param shows (status ok with the
 * public DTO, login, not-allowed or not-found); loaded fresh on every call.
 */
export const getHostingPage = createServerFn({ method: "GET" })
  .validator(z.object({ site: z.string().min(1).max(300) }))
  .handler(async ({ data }) => {
    const { loadHostingPage } = await import("./hosting.server");
    return loadHostingPage(data.site);
  });
