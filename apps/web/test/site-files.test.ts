import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { mockWebEnv } from "./helpers/env";
import { callRoute } from "./helpers/start-route";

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

/** The bytes Next's metadata routes served (resolve-route-data), frozen. */
describe("site files: serialization", () => {
  it.each(["docs.acme.com", "app.agentset.ai", "acme.localhost:3000"])(
    "robots.txt for %s",
    (host) => {
      expect(files.robotsTxt(files.robotsData(host))).toBe(
        `User-Agent: *\nAllow: /\n\nSitemap: https://${host}/sitemap.xml\n`,
      );
    },
  );

  it.each(["docs.acme.com", "acme.localhost:3000"])(
    "sitemap.xml for %s",
    (host) => {
      const data = files.sitemapData(host, new Date("2026-01-02T03:04:05Z"));
      expect(files.sitemapXml(data)).toBe(
        '<?xml version="1.0" encoding="UTF-8"?>\n' +
          '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
          `<url>\n<loc>https://${host}</loc>\n<lastmod>2026-01-02T03:04:05.000Z</lastmod>\n</url>\n` +
          "</urlset>\n",
      );
    },
  );

  it("sitemap.xml of a deployment URL lists the app host", () => {
    const [entry] = files.sitemapData("agentset-git-x.vercel.app");
    expect(entry?.url).toBe("https://app.agentset.ai");
  });
});

describe("site file routes", () => {
  const get = (path: string, host: string) =>
    new Request(`https://${host}${path}`, { headers: { host } });

  it("robots.txt names the request host's sitemap", async () => {
    const { Route } = await import("@/routes/robots[.]txt");
    const res = await callRoute(Route, get("/robots.txt", "docs.acme.com"));

    expect(res.headers.get("content-type")).toBe("text/plain");
    expect(res.headers.get("cache-control")).toBe(
      "public, max-age=0, must-revalidate",
    );
    expect(await res.text()).toBe(
      files.robotsTxt(files.robotsData("docs.acme.com")),
    );
  });

  it("sitemap.xml lists the request host", async () => {
    const { Route } = await import("@/routes/sitemap[.]xml");
    const res = await callRoute(Route, get("/sitemap.xml", "docs.acme.com"));

    expect(res.headers.get("content-type")).toBe("application/xml");
    expect(await res.text()).toContain("<loc>https://docs.acme.com</loc>");
  });

  it("manifest.webmanifest serves the shared data", async () => {
    const { Route } = await import("@/routes/manifest[.]webmanifest");
    const res = await callRoute(
      Route,
      get("/manifest.webmanifest", "app.agentset.ai"),
    );

    expect(res.headers.get("content-type")).toBe("application/manifest+json");
    expect(await res.text()).toBe(JSON.stringify(files.manifestData));
  });
});
