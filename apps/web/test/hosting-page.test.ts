/**
 * What a hosting page shows on Start (lib/start/hosting.server.ts, behind
 * the `_hosting/$site` route's server function): the public DTO only, the
 * access decided from the hosting as stored now (F2), the visitor's session
 * resolved with the request host's auth instance.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Hosting } from "@agentset/db/types";

import { inStartRequest } from "./helpers/start-request";

const PUBLIC_KEYS = [
  "citationMetadataPath",
  "exampleQuestions",
  "exampleSearchQueries",
  "logo",
  "namespaceId",
  "searchEnabled",
  "title",
  "welcomeMessage",
];

const COOKIE = "__Secure-better-auth.session_token=token.signature";

const hostingRow: Hosting = {
  id: "hosting-1",
  namespaceId: "ns-1",
  title: "Docs",
  slug: "docs",
  logo: "https://example.com/logo.png",
  ogTitle: "OG title",
  ogDescription: "OG description",
  ogImage: "https://example.com/og.png",
  systemPrompt: "internal prompt",
  exampleQuestions: ["What is this?"],
  citationMetadataPath: "title",
  welcomeMessage: "Welcome",
  searchEnabled: true,
  exampleSearchQueries: ["pricing"],
  rerankConfig: { model: "cohere:rerank-v4.0-pro" },
  llmConfig: { model: "openai:gpt-5-mini" },
  topK: 50,
  protected: true,
  allowedEmails: ["person@example.com"],
  allowedEmailDomains: ["example.com"],
  createdAt: new Date("2026-01-01T00:00:00Z"),
  updatedAt: new Date("2026-01-02T00:00:00Z"),
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.doUnmock("@agentset/db/client");
  vi.doUnmock("@/lib/auth");
});

describe("toPublicHosting", () => {
  it("keeps only the fields hosted pages render", async () => {
    const { toPublicHosting } =
      await import("@/features/hosting-site/lib/public-hosting");
    const result = toPublicHosting(hostingRow);

    expect(Object.keys(result).sort()).toEqual(PUBLIC_KEYS);
    expect(result).toEqual({
      namespaceId: "ns-1",
      title: "Docs",
      logo: "https://example.com/logo.png",
      welcomeMessage: "Welcome",
      exampleQuestions: ["What is this?"],
      exampleSearchQueries: ["pricing"],
      searchEnabled: true,
      citationMetadataPath: "title",
    });
  });
});

describe("hosting page", () => {
  const load = async ({
    row = hostingRow,
    host = "docs.example.com",
    site = `d.${host}`,
    user = null,
    member = false,
    cookie = COOKIE,
  }: {
    row?: Hosting;
    host?: string;
    site?: string;
    user?: { id: string; email: string } | null;
    member?: boolean;
    cookie?: string | null;
  } = {}) => {
    vi.resetModules();
    // app.agentset.ai is an app host whether or not env defaults apply (CI
    // runs unit tests with SKIP_ENV_VALIDATION)
    vi.stubEnv("NEXT_PUBLIC_APP_SHORT_DOMAIN", "agentset.ai");
    const loadSessionForHost = vi.fn((_headers: Headers, _host: string) =>
      Promise.resolve(user && { user, session: {} }),
    );
    const findFirst = vi.fn(() =>
      Promise.resolve({
        ...row,
        namespace: { organization: { name: "Acme" } },
      }),
    );
    vi.doMock("@agentset/db/client", () => ({
      drizzleDb: {
        query: {
          hosting: { findFirst },
          member: {
            findFirst: () =>
              Promise.resolve(member ? { id: "member-1" } : undefined),
          },
        },
      },
    }));
    vi.doMock("@/lib/auth", () => ({ loadSessionForHost }));

    const { loadHostingPage } = await import("@/lib/start/hosting.server");
    const page = () =>
      inStartRequest(
        new Request(`https://${host}/`, {
          headers: { host, ...(cookie && { cookie }) },
        }),
        () => loadHostingPage(site),
      );

    return { page, loadSessionForHost, findFirst };
  };

  it("passes only display fields, and the metadata, to the page", async () => {
    const { page } = await load({ row: { ...hostingRow, protected: false } });
    const { result } = await page();

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(Object.keys(result.hosting).sort()).toEqual(PUBLIC_KEYS);
    expect(result.head).toEqual({
      title: "OG title",
      description: "OG description",
      image: "https://example.com/og.png",
      icon: "https://example.com/logo.png",
    });

    const serialized = JSON.stringify(result);
    for (const value of [
      "internal prompt",
      "person@example.com",
      "cohere:",
      "openai:",
      "Acme",
    ]) {
      expect(serialized).not.toContain(value);
    }
  });

  it("falls back to the title, then the organization, for the metadata", async () => {
    const untitled = { ...hostingRow, protected: false, ogTitle: null };
    const titled = await load({ row: untitled });
    const { result } = await titled.page();
    expect(result.status === "ok" && result.head.title).toBe("Docs");

    const bare = await load({ row: { ...untitled, title: "" } });
    const { result: fallback } = await bare.page();
    expect(fallback.status === "ok" && fallback.head.title).toBe("Acme");
  });

  it("looks up no session for a public hosting", async () => {
    const { page, loadSessionForHost } = await load({
      row: { ...hostingRow, protected: false },
    });

    expect((await page()).result.status).toBe("ok");
    expect(loadSessionForHost).not.toHaveBeenCalled();
  });

  it("finds a custom domain's hosting only on that host", async () => {
    const { page, findFirst } = await load({ site: "d.other.example.com" });

    expect((await page()).result).toEqual({ status: "not-found" });
    expect(findFirst).not.toHaveBeenCalled();
  });

  it("finds a hosting by slug only on app hosts", async () => {
    const { page, findFirst } = await load({ site: "s.docs" });

    expect((await page()).result).toEqual({ status: "not-found" });
    expect(findFirst).not.toHaveBeenCalled();
  });

  describe("re-checks a protected hosting as stored now", () => {
    it("sends a custom domain visitor without a session to its login", async () => {
      const { page, loadSessionForHost } = await load({ cookie: null });

      // the slug isn't told on a custom domain
      expect((await page()).result).toEqual({ status: "login", slug: null });
      expect(loadSessionForHost).not.toHaveBeenCalled();
    });

    it("looks the session up with the request host's auth instance", async () => {
      const { page, loadSessionForHost } = await load();

      expect((await page()).result).toEqual({ status: "login", slug: null });
      expect(loadSessionForHost).toHaveBeenCalledWith(
        expect.any(Headers),
        "docs.example.com",
      );
    });

    it("sends /a/<slug> to the app login without a session", async () => {
      const { page } = await load({ host: "app.agentset.ai", site: "s.docs" });

      expect((await page()).result).toEqual({ status: "login", slug: "docs" });
    });

    it("opens the hosting for an allowed email or domain", async () => {
      for (const email of ["person@example.com", "other@example.com"]) {
        const { page } = await load({ user: { id: "user-1", email } });
        expect((await page()).result.status, email).toBe("ok");
      }
    });

    it("opens the hosting for a member of its organization", async () => {
      const { page } = await load({
        user: { id: "user-1", email: "member@other.test" },
        member: true,
      });

      expect((await page()).result.status).toBe("ok");
    });

    it("shows not-allowed to anyone else, with no hosting data", async () => {
      const { page } = await load({
        user: { id: "user-1", email: "person@other.test" },
      });

      expect((await page()).result).toEqual({ status: "not-allowed" });
    });
  });
});
