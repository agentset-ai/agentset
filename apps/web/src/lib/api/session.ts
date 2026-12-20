import type { NextRequest } from "next/server";

import type { Namespace } from "@agentset/db";
import { db } from "@agentset/db/client";
import { normalizeId } from "@agentset/utils";

import type { Session } from "../auth-types";
import { AgentsetApiError } from "../api/errors";
import { getAppSession } from "../auth";

type AuthenticateSessionResult<T extends string | undefined> = T extends string
  ? {
      namespace: Namespace;
      session: Session;
    }
  : { session: Session };

export const authenticateRequestSession = async <T extends string | undefined>(
  request: NextRequest,
  namespaceId?: T,
): Promise<AuthenticateSessionResult<T>> => {
  const session = await getAppSession(request.headers);

  if (!session) {
    throw new AgentsetApiError({
      code: "unauthorized",
      message: "Unauthorized",
    });
  }

  if (!namespaceId) {
    return { session } as T extends string
      ? {
          namespace: NonNullable<
            Awaited<ReturnType<typeof db.namespace.findUnique>>
          >;
          session: Session;
        }
      : { session: Session };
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
