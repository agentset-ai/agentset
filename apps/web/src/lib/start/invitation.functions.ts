import { createServerFn } from "@tanstack/react-start";
import { z } from "zod/v4";

/**
 * F4: the invitation page's data, for the signed-in user only (status
 * `login` without an app session).
 */
export const getInvitationPage = createServerFn({ method: "GET" })
  .validator(z.object({ id: z.string().min(1).max(200) }))
  .handler(async ({ data }) => {
    const { loadInvitationPage } = await import("./invitation.server");
    return loadInvitationPage(data.id);
  });
