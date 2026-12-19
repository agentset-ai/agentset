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
  vi.doUnmock("@agentset/db/client");
  vi.doUnmock("@/app/[hostingId]/(defaultLayout)/header");
  vi.doUnmock("@/lib/metadata");
});

describe("toPublicHosting", () => {
  it("keeps only the fields hosted pages render", async () => {
    const { toPublicHosting } =
      await import("@/app/[hostingId]/(defaultLayout)/public-hosting");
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
  const renderLayout = async () => {
    vi.resetModules();
    vi.doMock("@agentset/db/client", () => ({
      db: {
        hosting: {
          findFirst: () =>
            Promise.resolve({
              ...hostingRow,
              namespace: { organization: { name: "Acme" } },
            }),
        },
      },
    }));
    vi.doMock("@/app/[hostingId]/(defaultLayout)/header", () => ({
      default: () => null,
    }));
    vi.doMock("@/lib/metadata", () => ({ constructMetadata: () => ({}) }));

    const { default: Layout } =
      await import("@/app/[hostingId]/(defaultLayout)/layout");
    const { HostingProvider } = await import("@/contexts/hosting-context");
    const element = (await Layout({
      params: Promise.resolve({ hostingId: "hosting-1" }),
      children: null,
    })) as React.ReactElement<{ hosting: Record<string, unknown> }>;

    return { element, HostingProvider };
  };

  it("passes only display fields to the hosting provider", async () => {
    const { element, HostingProvider } = await renderLayout();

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
});
