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
  const findUnique = vi.fn(() =>
    Promise.resolve({ id: "abc", organizationId: "org1" }),
  );
  vi.doMock("@agentset/db/client", () => ({
    db: { namespace: { findUnique } },
  }));
  const { authenticateRequestSession } = await import("@/lib/api/session");
  return { authenticateRequestSession, findUnique };
};

afterEach(() => {
  vi.doUnmock("@agentset/db/client");
});

describe("authenticateRequestSession", () => {
  it.each(["ns_abc", "abc"])(
    "looks up namespace %s by its raw id",
    async (id) => {
      const { authenticateRequestSession, findUnique } = await load();

      await authenticateRequestSession(
        new Request(`https://app.test/api/chat?namespaceId=${id}`),
        id,
        getAppSession,
      );

      expect(findUnique).toHaveBeenCalledExactlyOnceWith({
        where: {
          id: "abc",
          organization: { members: { some: { userId: "user1" } } },
        },
      });
    },
  );
});
