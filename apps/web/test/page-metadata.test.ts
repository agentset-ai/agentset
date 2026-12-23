/**
 * Page metadata of the app pages: Start route `head()`s (`pageHead`, below
 * the root `constructHead()`) give the tags Next rendered from its
 * `metadata` exports, frozen below.
 */
import type { PageKey } from "@/lib/seo";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { mockWebEnv } from "./helpers/env";

/**
 * Document title, and Open Graph / Twitter title, of each page as Next
 * rendered them (resolved from the root and page `metadata`).
 */
const TITLES: Record<PageKey, [title: string, social: string]> = {
  login: ["Login", "Login"],
  createOrganization: ["Create Organization", "Create Organization"],
  hostingLogin: ["Login", "Login"],
  profile: ["Profile | General", "Profile | General"],
  profileSecurity: ["Profile | Security", "Profile | Security"],
  settings: ["Settings | Agentset", "Settings"],
  apiKeys: ["API Keys | Agentset", "API Keys"],
  organizationDanger: ["Danger | Agentset", "Danger"],
  namespaceDanger: ["Danger | Agentset", "Danger"],
  team: ["Team | Agentset", "Team"],
  webhooks: ["Webhooks | Agentset", "Webhooks"],
  billing: ["Billing | Agentset", "Billing"],
};

const DESCRIPTION =
  "The open-source RAG platform: built-in citations, deep research, 22+ file formats, partitions, MCP server, and more.";
const IMAGE = "https://agentset.ai/og/cover.png";

/** The tags Next rendered for a page with these titles. */
const nextTags = ([title, social]: [string, string]) => ({
  title,
  description: DESCRIPTION,
  "og:title": social,
  "og:description": DESCRIPTION,
  "og:image": IMAGE,
  "twitter:card": "summary_large_image",
  "twitter:title": social,
  "twitter:description": DESCRIPTION,
  "twitter:image": IMAGE,
});

const load = async () => {
  vi.resetModules();
  mockWebEnv(() => ({
    env: {
      NEXT_PUBLIC_APP_NAME: "Agentset",
      NEXT_PUBLIC_APP_SHORT_DOMAIN: "agentset.ai",
      NEXT_PUBLIC_VERCEL_ENV: "production",
    },
  }));
  return import("@/lib/seo");
};

let mod: Awaited<ReturnType<typeof load>>;

beforeEach(async () => {
  mod = await load();
});

afterEach(() => {
  vi.doUnmock("@/env.client");
  vi.doUnmock("@/env.server");
});

type Meta = Record<string, string | undefined>;

/** The tags a head gives the document: the child's replace the root's. */
const document = (...heads: { meta: Meta[] }[]) => {
  const tags = new Map<string, string | undefined>();
  for (const { meta } of heads) {
    for (const tag of meta) {
      const key =
        tag.title !== undefined ? "title" : (tag.name ?? tag.property);
      if (key) tags.set(key, tag.title ?? tag.content);
    }
  }
  return Object.fromEntries(tags);
};

describe("page metadata", () => {
  it("covers every page of the table", () => {
    expect(Object.keys(mod.PAGE_META).sort()).toEqual(
      Object.keys(TITLES).sort(),
    );
  });

  it.each(Object.keys(TITLES) as PageKey[])(
    "%s: the tags Next rendered, root defaults included",
    (page) => {
      expect(document(mod.constructHead(), mod.pageHead(page))).toEqual(
        nextTags(TITLES[page]),
      );
    },
  );

  it("plain titles change only the titles", () => {
    expect(mod.pageHead("login")).toEqual({
      meta: [
        { title: "Login" },
        { property: "og:title", content: "Login" },
        { name: "twitter:title", content: "Login" },
      ],
    });
  });

  it("the root: Agentset Console with the default description and image", () => {
    expect(document(mod.constructHead())).toEqual({
      title: "Agentset Console",
      description: mod.DEFAULT_DESCRIPTION,
      "og:title": "Agentset Console",
      "og:description": mod.DEFAULT_DESCRIPTION,
      "og:image": mod.DEFAULT_IMAGE,
      "twitter:card": "summary_large_image",
      "twitter:title": "Agentset Console",
      "twitter:description": mod.DEFAULT_DESCRIPTION,
      "twitter:image": mod.DEFAULT_IMAGE,
    });
    expect(document(mod.constructHead())).toEqual(
      nextTags(["Agentset Console", "Agentset Console"]),
    );
  });
});
