import type { Namespace } from "@agentset/db/types";
import { AgentsetApiError } from "@agentset/api/errors";
import { db } from "@agentset/db/client";
import { normalizeId } from "@agentset/utils";

import type { Session } from "../auth-types";

/** The app session of request headers (Next or Start auth module). */
export type GetAppSession = (headers: Headers) => Promise<Session | null>;

type AuthenticateSessionResult<T extends string | undefined> = T extends string
  ? {
      namespace: Namespace;
      session: Session;
    }
  : { session: Session };

export const authenticateRequestSession = async <T extends string | undefined>(
  request: Request,
  namespaceId: T | undefined,
  getAppSession: GetAppSession,
): Promise<AuthenticateSessionResult<T>> => {
  const session = await getAppSession(request.headers);

  if (!session) {
    throw new AgentsetApiError({
      code: "unauthorized",
      message: "Unauthorized",
    });
  }

  if (!namespaceId) {
    return { session } as AuthenticateSessionResult<T>;
  }

  const namespace = await db.namespace.findUnique({
    where: {
      // the dashboard holds prefixed ids (`ns_…`)
      id: normalizeId(namespaceId, "ns_"),
      organization: {
        members: {
          some: {
            userId: session.user.id,
          },
        },
      },
    },
  });

  if (!namespace) {
    throw new AgentsetApiError({
      code: "not_found",
      message: "Namespace not found",
    });
  }

  // TODO: check role
  return { namespace, session } as AuthenticateSessionResult<T>;
};
