import type { NextRequest } from "next/server";

import type { Hosting } from "@agentset/db";
import { db } from "@agentset/db/client";

import type { SessionAccess } from "../session-host";
import { getSessionForHost } from "../auth";
import { canUseSession, isHostingDomainHost } from "../session-host";
import { AgentsetApiError } from "./errors";

export const hostingAuth = async (
  req: NextRequest,
  hosting: Pick<
    Hosting,
    "protected" | "allowedEmails" | "allowedEmailDomains"
  > & { namespace: { id: string }; domain: { slug: string } | null },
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
  const allowedEmailDomains = hosting.allowedEmailDomains;
  const allowedEmails = hosting.allowedEmails;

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
