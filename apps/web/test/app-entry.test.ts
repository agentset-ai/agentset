/**
 * A1–A3 on the app host (lib/app-entry.ts), as the Next proxy and the
 * TanStack Start request middleware apply them.
 */
import type { Session } from "@/lib/auth-types";
import type { HostSession } from "@/lib/host-session";
import { resolveAppEntry } from "@/lib/app-entry";
import { describe, expect, it, vi } from "vitest";

const SESSION = {
  session: { id: "ses_1", activeOrganizationId: "org_1" },
  user: { id: "user_1", email: "user@example.com" },
} as unknown as Session;

const SIGNED_IN: HostSession = { state: "signed-in", session: SESSION };

const entry = (
  path: string,
  {
    cookie = true,
    session = SIGNED_IN,
    slug = "acme" as string | null,
  }: { cookie?: boolean; session?: HostSession; slug?: string | null } = {},
) => {
  const lookupSession = vi.fn(() => Promise.resolve(session));
  const defaultOrganizationSlug = vi.fn(() => Promise.resolve(slug));
  return {
    lookupSession,
    defaultOrganizationSlug,
    result: resolveAppEntry({
      path,
      hasSessionCookie: cookie,
      lookupSession,
      defaultOrganizationSlug,
    }),
  };
};

const render = (clearCookie = false) => ({ action: "render", clearCookie });
const redirect = (location: string, clearCookie = false) => ({
  action: "redirect",
  location,
  clearCookie,
});

describe("A1: no session cookie", () => {
  it.each(["/", "/acme", "/acme/ns/documents", "/profile", "/api"])(
    "%s → /login, no lookup",
    async (path) => {
      const { result, lookupSession } = entry(path, { cookie: false });
      expect(await result).toEqual(redirect("/login"));
      expect(lookupSession).not.toHaveBeenCalled();
    },
  );

  it.each([
    "/login",
    "/login?x",
    "/loginx",
    "/invitation/inv_1",
    "/invitation",
  ])("%s renders", async (path) => {
    const { result, lookupSession } = entry(path, { cookie: false });
    expect(await result).toEqual(render());
    expect(lookupSession).not.toHaveBeenCalled();
  });
});

describe("A2: /login with a cookie", () => {
  it.each(["/login", "/loginx"])("signed in: %s → /", async (path) => {
    expect(await entry(path).result).toEqual(redirect("/"));
  });

  it("signed out: renders the login page and deletes the cookie", async () => {
    const { result } = entry("/login", { session: { state: "signed-out" } });
    expect(await result).toEqual(render(true));
  });

  it("unknown: renders the login page and keeps the cookie", async () => {
    const { result } = entry("/login", { session: { state: "unknown" } });
    expect(await result).toEqual(render(false));
  });
});

describe("A3: / with a cookie", () => {
  it("signed in → the default organization", async () => {
    const { result, defaultOrganizationSlug } = entry("/");
    expect(await result).toEqual(redirect("/acme"));
    expect(defaultOrganizationSlug).toHaveBeenCalledWith(SESSION);
  });

  it("signed in without an organization → /create-organization", async () => {
    expect(await entry("/", { slug: null }).result).toEqual(
      redirect("/create-organization"),
    );
  });

  it("signed out → /login, the cookie deleted", async () => {
    const { result, defaultOrganizationSlug } = entry("/", {
      session: { state: "signed-out" },
    });
    expect(await result).toEqual(redirect("/login", true));
    expect(defaultOrganizationSlug).not.toHaveBeenCalled();
  });

  it("unknown → /login, the cookie kept", async () => {
    expect(await entry("/", { session: { state: "unknown" } }).result).toEqual(
      redirect("/login", false),
    );
  });
});

describe("A4: other paths with a cookie", () => {
  it.each(["/acme", "/acme/team", "/profile", "/create-organization"])(
    "%s renders without a lookup",
    async (path) => {
      const { result, lookupSession } = entry(path);
      expect(await result).toEqual(render());
      expect(lookupSession).not.toHaveBeenCalled();
    },
  );
});
