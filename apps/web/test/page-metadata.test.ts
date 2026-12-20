/**
 * Page metadata of the app pages: Next `metadata` exports (`pageMetadata`)
 * and Start route `head()`s (`pageHead`, below the root `constructHead()`)
 * come from one table and give the same tags.
 */
import type { PageKey } from "@/lib/seo";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { mockWebEnv } from "./helpers/env";

/** Document titles of the pages, as Next rendered them before the table. */
const TITLES: Record<PageKey, string> = {
  login: "Login",
  createOrganization: "Create Organization",
  hostingLogin: "Login",
  profile: "Profile | General",
  profileSecurity: "Profile | Security",
  settings: "Settings | Agentset",
  apiKeys: "API Keys | Agentset",
  organizationDanger: "Danger | Agentset",
  namespaceDanger: "Danger | Agentset",
  team: "Team | Agentset",
  webhooks: "Webhooks | Agentset",
  billing: "Billing | Agentset",
};

const load = async () => {
  vi.resetModules();
  mockWebEnv(() => ({
    env: {
      NEXT_PUBLIC_APP_NAME: "Agentset",
      NEXT_PUBLIC_APP_SHORT_DOMAIN: "agentset.ai",
      NEXT_PUBLIC_VERCEL_ENV: "production",
    },
  }));
  return {
    ...(await import("@/lib/metadata")),
    ...(await import("@/lib/seo")),
  };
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

/**
 * The same tags from Next metadata objects (root, then page), as Next
 * resolves them: Open Graph and Twitter titles default to the document
 * title.
 */
const nextDocument = (...metadata: Record<string, unknown>[]) => {
  const merged = Object.assign({}, ...metadata) as {
    title?: string;
    description?: string;
    openGraph?: { title?: string; description?: string; images?: string };
    twitter?: {
      title?: string;
      description?: string;
      card?: string;
      images?: string[];
    };
  };
  return Object.fromEntries(
    Object.entries({
      title: merged.title,
      description: merged.description,
      "og:title": merged.openGraph?.title ?? merged.title,
      "og:description": merged.openGraph?.description,
      "og:image": merged.openGraph?.images,
      "twitter:card": merged.twitter?.card,
      "twitter:title":
        merged.twitter?.title ?? merged.openGraph?.title ?? merged.title,
      "twitter:description": merged.twitter?.description,
      "twitter:image": merged.twitter?.images?.[0],
    }).filter(([, value]) => value !== undefined),
  );
};

describe("page metadata", () => {
  it("covers every page of the table", () => {
    expect(Object.keys(mod.PAGE_META).sort()).toEqual(
      Object.keys(TITLES).sort(),
    );
  });

  it.each(Object.keys(TITLES) as PageKey[])(
    "%s: the same document title on Next and Start",
    (page) => {
      expect(mod.pageMetadata(page).title).toBe(TITLES[page]);
      expect(document(mod.constructHead(), mod.pageHead(page)).title).toBe(
        TITLES[page],
      );
    },
  );

  it.each(Object.keys(TITLES) as PageKey[])(
    "%s: the same tags on Next and Start, root defaults included",
    (page) => {
      const start = document(mod.constructHead(), mod.pageHead(page));
      const next = nextDocument(
        mod.constructMetadata() as Record<string, unknown>,
        mod.pageMetadata(page) as Record<string, unknown>,
      );
      expect(start).toEqual(next);
    },
  );

  it("plain titles change only the titles", () => {
    expect(mod.pageMetadata("login")).toEqual({ title: "Login" });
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
      nextDocument(mod.constructMetadata() as Record<string, unknown>),
    );
  });
});
