import type { Hosting } from "@agentset/db/types";
import { AgentsetApiError } from "@agentset/api/errors";
import { db } from "@agentset/db/client";

import type { Session } from "../auth-types";
import type { SessionAccess } from "../session-host";
import { canUseSession, isHostingDomainHost } from "../session-host";

/** The session of request headers on a host (Next or Start auth module). */
export type GetSessionForHost = (
  headers: Headers,
  host: string | null,
) => Promise<Session | null>;

export const hostingAuth = async (
  req: Request,
  hosting: Pick<
    Hosting,
    "protected" | "allowedEmails" | "allowedEmailDomains"
  > & { namespace: { id: string }; domain: { slug: string } | null },
  getSessionForHost: GetSessionForHost,
) => {
  if (!hosting.protected) return true;

  const host = req.headers.get("host");
  const session = await getSessionForHost(req.headers, host);

  // a session from a custom domain only opens the hosting served there
  const access: SessionAccess =
    host && isHostingDomainHost(hosting.domain?.slug, host)
      ? { scope: "hosting", host }
      : { scope: "app" };

  if (!session || !canUseSession(session.session, access)) {
    throw new AgentsetApiError({
      code: "unauthorized",
      message: "Unauthorized",
    });
  }

  const email = session.user.email;
  const emailDomain = email.split("@")[1] ?? "";
  // a NULL text[] reads as [] (as Prisma reads it)
  const allowedEmailDomains = hosting.allowedEmailDomains ?? [];
  const allowedEmails = hosting.allowedEmails ?? [];

  if (allowedEmails.includes(email)) return true;
  if (allowedEmailDomains.includes(emailDomain)) return true;

  // check if they're members
  const member = await db.member.findFirst({
    where: {
      userId: session.user.id,
      organization: {
        namespaces: {
          some: {
            id: hosting.namespace.id,
          },
        },
      },
    },
  });

  if (member) return true;

  throw new AgentsetApiError({
    code: "unauthorized",
    message: "Unauthorized",
  });
};
