import * as React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Hosting } from "@agentset/db/browser";

// The package sources are compiled with the classic JSX runtime here
vi.stubGlobal("React", React);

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
  vi.doUnmock("@/features/hosting-site/components/header");
  vi.doUnmock("@/lib/metadata");
  vi.doUnmock("@/lib/auth");
  vi.doUnmock("next/headers");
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

describe("hosted page layout", () => {
  const renderLayout = async ({
    row = hostingRow,
    host = "docs.example.com",
    user = null,
    member = false,
  }: {
    row?: Hosting;
    host?: string;
    user?: { id: string; email: string } | null;
    member?: boolean;
  } = {}) => {
    vi.resetModules();
    // app.agentset.ai is an app host whether or not env defaults apply (CI
    // runs unit tests with SKIP_ENV_VALIDATION)
    vi.stubEnv("NEXT_PUBLIC_APP_SHORT_DOMAIN", "agentset.ai");
    const getSessionForHost = vi.fn(() =>
      Promise.resolve(user && { user, session: {} }),
    );
    vi.doMock("@agentset/db/client", () => ({
      db: {
        hosting: {
          findFirst: () =>
            Promise.resolve({
              ...row,
              namespace: { organization: { name: "Acme" } },
            }),
        },
        member: {
          findFirst: () => Promise.resolve(member ? { id: "member-1" } : null),
        },
      },
    }));
    vi.doMock("next/headers", () => ({
      headers: () => Promise.resolve(new Headers({ host })),
    }));
    vi.doMock("@/lib/auth", () => ({ getSessionForHost }));
    vi.doMock("@/features/hosting-site/components/header", () => ({
      default: () => null,
    }));
    vi.doMock("@/lib/metadata", () => ({
      constructMetadata: (metadata: object) => metadata,
    }));

    const { default: Layout, generateMetadata } =
      await import("@/app/[hostingId]/(defaultLayout)/layout");
    const { HostingProvider } = await import("@/contexts/hosting-context");
    const { HostingLoginPage } =
      await import("@/features/hosting-site/components/login-page");
    const { default: NotAllowed } =
      await import("@/features/hosting-site/components/not-allowed-page");
    const props = {
      params: Promise.resolve({ hostingId: "hosting-1" }),
      children: null,
    };
    const render = async () =>
      (await Layout(props)) as React.ReactElement<{
        hosting: Record<string, unknown>;
      }>;

    return {
      render,
      metadata: () => generateMetadata(props),
      getSessionForHost,
      HostingProvider,
      HostingLoginPage,
      NotAllowed,
    };
  };

  it("passes only display fields to the hosting provider", async () => {
    const { render, HostingProvider } = await renderLayout({
      row: { ...hostingRow, protected: false },
    });
    const element = await render();

    expect(element.type).toBe(HostingProvider);
    expect(Object.keys(element.props.hosting).sort()).toEqual(PUBLIC_KEYS);

    const serialized = JSON.stringify(element.props.hosting);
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

  it("looks up no session for a public hosting", async () => {
    const { render, getSessionForHost, HostingProvider } = await renderLayout({
      row: { ...hostingRow, protected: false },
    });

    expect((await render()).type).toBe(HostingProvider);
    expect(getSessionForHost).not.toHaveBeenCalled();
  });

  describe("re-checks a protected hosting as stored now", () => {
    it("renders the login page on a custom domain without a session", async () => {
      const { render, metadata, getSessionForHost, HostingLoginPage } =
        await renderLayout();

      expect((await render()).type).toBe(HostingLoginPage);
      expect(await metadata()).toEqual({ title: "Login" });
      expect(getSessionForHost).toHaveBeenCalledWith(
        expect.any(Headers),
        "docs.example.com",
      );
    });

    it("redirects /a/<slug> to the app login without a session", async () => {
      const { render } = await renderLayout({ host: "app.agentset.ai" });

      await expect(render()).rejects.toMatchObject({
        digest: expect.stringContaining(";/login?r=%2Fa%2Fdocs;"),
      });
    });

    it("renders the hosting for an allowed email or domain", async () => {
      for (const email of ["person@example.com", "other@example.com"]) {
        const { render, HostingProvider } = await renderLayout({
          user: { id: "user-1", email },
        });
        expect((await render()).type, email).toBe(HostingProvider);
      }
    });

    it("renders the hosting for a member of its organization", async () => {
      const { render, HostingProvider } = await renderLayout({
        user: { id: "user-1", email: "member@other.test" },
        member: true,
      });

      expect((await render()).type).toBe(HostingProvider);
    });

    it("renders not-allowed for anyone else, with no hosting metadata", async () => {
      const { render, metadata, NotAllowed } = await renderLayout({
        user: { id: "user-1", email: "person@other.test" },
      });

      expect((await render()).type).toBe(NotAllowed);
      expect(await metadata()).toEqual({});
    });
  });
});
