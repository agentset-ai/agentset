import { normalizeId } from "@agentset/utils";

import type { AuthContext, BaseContext, ScopeContext } from "../context";
import { AgentsetApiError } from "../../errors";
import { getCachedNamespace } from "../../services/namespaces/cache";
import {
  getMembership,
  getNamespaceForMember,
} from "../../services/organizations/membership";
import { mw, scopeOf } from "./meta";

const resolveScope = async (
  { principal, reqHeaders }: BaseContext & AuthContext,
  namespaceScoped: boolean,
  input: unknown,
): Promise<ScopeContext> => {
  if (namespaceScoped) {
    const raw = (input as { namespaceId?: unknown } | undefined)?.namespaceId;
    const namespaceId = normalizeId(typeof raw === "string" ? raw : "", "ns_");
    if (!namespaceId) {
      throw new AgentsetApiError({
        code: "bad_request",
        message: "Invalid namespace ID.",
      });
    }

    if (principal.kind === "apiKey") {
      const namespace = await getCachedNamespace({
        namespaceId,
        organizationId: principal.organization.id,
      });
      if (!namespace) {
        throw new AgentsetApiError({
          code: "unauthorized",
          message: "Unauthorized: You don't have access to this namespace.",
        });
      }
      return {
        namespace,
        organization: principal.organization,
        role: undefined,
      };
    }

    // missing, another organization's or not ACTIVE: indistinguishable
    const found = await getNamespaceForMember({
      namespaceId,
      userId: principal.user.id,
    });
    if (!found) {
      throw new AgentsetApiError({
        code: "not_found",
        message: "Namespace not found",
      });
    }
    return found;
  }

  if (principal.kind === "apiKey") {
    return {
      namespace: undefined,
      organization: principal.organization,
      role: undefined,
    };
  }

  const header = reqHeaders?.get("x-organization-id");
  const organizationId = header ? normalizeId(header, "org_") : "";
  if (!organizationId) {
    throw new AgentsetApiError({
      code: "bad_request",
      message: "Missing organization",
    });
  }
  const membership = await getMembership({
    organizationId,
    userId: principal.user.id,
  });
  if (!membership) {
    throw new AgentsetApiError({
      code: "not_found",
      message: "Organization not found",
    });
  }
  return { ...membership, namespace: undefined };
};

/**
 * What the call acts on (`scopeOf`): the organization and, on namespace
 * procedures, the namespace, which must be ACTIVE for every principal.
 *
 * - API key: the key's organization; a namespace outside it or not ACTIVE
 *   → 401 (legacy).
 * - Session: the namespace's organization when the user is a member, else
 *   404 `not_found`. Organization-level procedures take the organization
 *   from `x-organization-id`: missing → 400, not a member → 404.
 */
export const namespaceMiddleware = mw<AuthContext>().middleware(
  async ({ context, next, procedure }, input) => {
    const scope = await resolveScope(
      context,
      scopeOf(procedure) === "namespace",
      input,
    );
    context.requestLog.organization = scope.organization;
    context.requestLog.namespaceId = scope.namespace?.id;
    return next({ context: scope });
  },
);

/** The namespace of a namespace-scoped procedure (set by namespaceMiddleware). */
export const scopedNamespace = ({
  namespace,
}: Pick<ScopeContext, "namespace">) => {
  if (!namespace) {
    throw new Error("namespace-scoped procedure without a namespace");
  }
  return namespace;
};
