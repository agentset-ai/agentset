import type { MemberRole } from "@agentset/api-contract";

import type { AuthContext, ScopeContext } from "../context";
import { AgentsetApiError } from "../../errors";
import { metaOf, mw } from "./meta";

const RANK: Record<MemberRole, number> = { member: 0, admin: 1, owner: 2 };

export const hasRole = (role: MemberRole, minRole: MemberRole) =>
  RANK[role] >= RANK[minRole];

/**
 * `meta.minRole` (default `member`) for session callers. API keys act for
 * the whole organization and skip it.
 */
export const roleMiddleware = mw<AuthContext & ScopeContext>().middleware(
  async ({ context, next, procedure }) => {
    const minRole = metaOf(procedure).minRole ?? "member";
    if (
      context.principal.kind === "session" &&
      !hasRole(context.role ?? "member", minRole)
    ) {
      throw new AgentsetApiError({
        code: "forbidden",
        message: "You don't have permission to do this in this organization.",
      });
    }
    return next();
  },
);
