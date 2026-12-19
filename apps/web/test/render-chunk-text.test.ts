import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

// The package sources are compiled with the classic JSX runtime here
vi.stubGlobal("React", React);

afterEach(() => {
  vi.doUnmock("@agentset/ui/copy-button");
  vi.doUnmock("@/trpc/react");
  vi.doUnmock("@/hooks/use-namespace");
});

const MARKUP = `<h1>Setup</h1><script src="app.js"></script><img src="logo.png">`;

const chunk = (text: string) => ({
  id: "chunk-1",
  score: 0.9,
  text,
  metadata: undefined,
});

const renderSearchChunk = async (
  text: string,
  props: { truncate?: boolean } = {},
) => {
  const { default: SearchChunk } = await import("@/components/search-chunk");
  return renderToStaticMarkup(
    React.createElement(SearchChunk, {
      chunk: chunk(text) as React.ComponentProps<typeof SearchChunk>["chunk"],
      ...props,
    }),
  );
};

describe("search chunk text", () => {
  it("keeps markdown and inline html formatting", async () => {
    const html = await renderSearchChunk(
      [
        "## Setup",
        "",
        "Run **bun install** first.",
        "",
        "| Plan | Pages |",
        "| --- | --- |",
        "| Free | 1000 |",
        "",
        "<table><tr><td>inline cell</td></tr></table>",
      ].join("\n"),
    );

    expect(html).toMatch(/<h2[^>]*>Setup<\/h2>/);
    expect(html).toMatch(/data-streamdown="strong">bun install</);
    expect(html).toContain("Free");
    expect(html).toMatch(/<td[^>]*>inline cell<\/td>/);
  });

  it("drops script elements, event handler attributes and script urls", async () => {
    const html = await renderSearchChunk(
      `before ${MARKUP} <img src="x.png" onerror="run()"> <a href="javascript:run()">link</a> after`,
    );

    expect(html).not.toContain("<script");
    expect(html).not.toContain("app.js");
    expect(html).not.toContain("onerror");
    expect(html).not.toContain("javascript:");
    expect(html).toContain("before");
    expect(html).toContain("after");
  });

  it("truncates long text and offers see more", async () => {
    const text = "a".repeat(600);
    const html = await renderSearchChunk(text, { truncate: true });

    expect(html).toContain(`${"a".repeat(500)}...`);
    expect(html).not.toContain("a".repeat(501));
    expect(html).toContain("See more");
  });

  it("shows full text when truncation is off", async () => {
    const text = "a".repeat(600);
    const html = await renderSearchChunk(text);

    expect(html).toContain("a".repeat(600));
    expect(html).not.toContain("See more");
  });
});

describe("dns record instructions", () => {
  const renderDnsRecord = async (instructions: string, warning?: string) => {
    vi.doMock("@agentset/ui/copy-button", () => ({ CopyButton: () => null }));
    const { DnsRecord } =
      await import("@/app/app.agentset.ai/(dashboard)/[slug]/[namespaceSlug]/hosting/domain-card/dns-record");
    return renderToStaticMarkup(
      React.createElement(DnsRecord, {
        instructions,
        records: [{ type: "TXT", name: "_vercel", value: "token" }],
        warning,
      }),
    );
  };

  it("renders inline code spans", async () => {
    const html = await renderDnsRecord(
      "Please set the following TXT record on <code>example.com</code> to prove ownership of <code>docs.example.com</code>:",
    );

    expect(html).toContain(
      "Please set the following TXT record on <code>example.com</code> to prove ownership of <code>docs.example.com</code>:</p>",
    );
  });

  it("renders any other markup as literal text", async () => {
    const html = await renderDnsRecord(
      `Configure <code>${MARKUP}</code> on ${MARKUP}`,
      MARKUP,
    );

    expect(html).not.toContain("<h1>");
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;h1&gt;Setup&lt;/h1&gt;");
  });
});

describe("chunks drawer search pattern", () => {
  const loadEscape = async () => {
    vi.doMock("@/trpc/react", () => ({ trpcClient: {} }));
    vi.doMock("@/hooks/use-namespace", () => ({ useNamespace: () => ({}) }));
    const { escapeRegExp } =
      await import("@/app/app.agentset.ai/(dashboard)/[slug]/[namespaceSlug]/documents/chunks-drawer");
    return escapeRegExp;
  };

  it("matches special characters literally", async () => {
    const escapeRegExp = await loadEscape();

    for (const term of [
      "(",
      "a.b",
      "[x]",
      "c++",
      "$1",
      "a|b",
      "\\d",
      "^?*{2}",
    ]) {
      const pattern = new RegExp(escapeRegExp(term), "gi");
      expect(`pre ${term} post`.match(pattern)).toEqual([term]);
    }
  });

  it("does not treat dots as wildcards", async () => {
    const escapeRegExp = await loadEscape();

    expect("axb".match(new RegExp(escapeRegExp("a.b"), "gi"))).toBeNull();
  });

  it("keeps case-insensitive matching", async () => {
    const escapeRegExp = await loadEscape();

    expect(
      "Total (USD) and total (usd)".match(
        new RegExp(escapeRegExp("(usd)"), "gi"),
      ),
    ).toEqual(["(USD)", "(usd)"]);
  });
});
