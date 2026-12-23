/**
 * The dashboard's chat (`/api/chat?namespaceId=…`) sends the namespace id
 * it holds, prefixed since the namespace pages moved to oRPC (L2-12); the
 * session lookup takes either form and still scopes to the user's
 * organizations.
 */
import type { Session } from "@/lib/auth-types";
import { afterEach, describe, expect, it, vi } from "vitest";

const getAppSession = () =>
  Promise.resolve({ user: { id: "user1" } } as Session);

const load = async () => {
  vi.resetModules();
  const findFirst = vi.fn(() =>
    Promise.resolve({ id: "abc", organizationId: "org1" }),
  );
  vi.doMock("@agentset/db/client", () => ({
    drizzleDb: { query: { namespace: { findFirst } } },
  }));
  const { authenticateRequestSession } = await import("@/lib/api/session");
  return { authenticateRequestSession, findFirst };
};

afterEach(() => {
  vi.doUnmock("@agentset/db/client");
});

describe("authenticateRequestSession", () => {
  it.each(["ns_abc", "abc"])(
    "looks up namespace %s by its raw id",
    async (id) => {
      const { authenticateRequestSession, findFirst } = await load();

      await authenticateRequestSession(
        new Request(`https://app.test/api/chat?namespaceId=${id}`),
        id,
        getAppSession,
      );

      expect(findFirst).toHaveBeenCalledExactlyOnceWith({
        where: {
          id: "abc",
          organization: { members: { userId: "user1" } },
        },
      });
    },
  );
});
