import {
  resolveManifest,
  resolveRobots,
  resolveSitemap,
} from "next/dist/build/webpack/loaders/metadata/resolve-route-data";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { mockWebEnv } from "./helpers/env";

const load = async () => {
  vi.resetModules();
  mockWebEnv(() => ({
    env: {
      NEXT_PUBLIC_APP_NAME: "Agentset",
      NEXT_PUBLIC_APP_SHORT_DOMAIN: "agentset.ai",
      NEXT_PUBLIC_VERCEL_ENV: "production",
    },
  }));
  return import("@/lib/site-files");
};

let files: Awaited<ReturnType<typeof load>>;

beforeEach(async () => {
  files = await load();
});

afterEach(() => {
  vi.doUnmock("@/env.client");
  vi.doUnmock("@/env.server");
});

/** The Start server routes serialize the data exactly as Next does. */
describe("site files: Next serialization parity", () => {
  it.each(["docs.acme.com", "app.agentset.ai", "acme.localhost:3000"])(
    "robots.txt for %s",
    (host) => {
      const data = files.robotsData(host);
      expect(files.robotsTxt(data)).toBe(resolveRobots(data));
      expect(files.robotsTxt(data)).toBe(
        `User-Agent: *\nAllow: /\n\nSitemap: https://${host}/sitemap.xml\n`,
      );
    },
  );

  it.each(["docs.acme.com", "acme.localhost:3000"])(
    "sitemap.xml for %s",
    (host) => {
      const data = files.sitemapData(host, new Date("2026-01-02T03:04:05Z"));
      expect(files.sitemapXml(data)).toBe(resolveSitemap(data));
      expect(files.sitemapXml(data)).toContain(
        `<loc>https://${host}</loc>\n<lastmod>2026-01-02T03:04:05.000Z</lastmod>`,
      );
    },
  );

  it("sitemap.xml of a deployment URL lists the app host", () => {
    const [entry] = files.sitemapData("agentset-git-x.vercel.app");
    expect(entry?.url).toBe("https://app.agentset.ai");
  });

  it("manifest.webmanifest", () => {
    expect(JSON.stringify(files.manifestData)).toBe(
      resolveManifest(files.manifestData),
    );
  });
});

describe("Next metadata routes return the shared data", () => {
  it("manifest", async () => {
    const { default: manifest } = await import("@/app/manifest");
    expect(manifest()).toEqual(files.manifestData);
  });
});
