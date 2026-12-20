/**
 * robots.txt, sitemap.xml and manifest.webmanifest: the data (Next metadata
 * routes in src/app return it as is) and Next's serialization of it, for the
 * Start server routes (next/dist/build/webpack/loaders/metadata/
 * resolve-route-data; test/site-files.test.ts compares the two).
 */
import { APP_HOSTNAME } from "./constants";

interface RobotsData {
  rules: { userAgent: string; allow: string }[];
  sitemap: string;
}

interface SitemapEntry {
  url: string;
  lastModified: Date;
}

export const robotsData = (host: string): RobotsData => ({
  rules: [{ userAgent: "*", allow: "/" }],
  sitemap: `https://${host}/sitemap.xml`,
});

export const sitemapData = (
  host: string,
  lastModified = new Date(),
): SitemapEntry[] => [
  {
    // deployment URLs (previews) are app hosts in every region (F-3), as in
    // the proxy's parse()
    url: `https://${host.endsWith(".vercel.app") ? APP_HOSTNAME : host}`,
    lastModified,
  },
];

export const manifestData = {
  name: "Agentset: Build Frontier RAG Apps",
  lang: "en",
  short_name: "Agentset",
  description:
    "The open-source RAG platform: built-in citations, deep research, 22+ file formats, partitions, MCP server, and more.",
  start_url: "/",
  display: "standalone" as const,
  background_color: "#ffffff",
  theme_color: "#000000",
  icons: [
    {
      src: "/icons/android-chrome-192x192.png",
      sizes: "192x192",
      type: "image/png",
    },
    {
      src: "/icons/android-chrome-512x512.png",
      sizes: "512x512",
      type: "image/png",
    },
  ],
};

export const robotsTxt = ({ rules, sitemap }: RobotsData) =>
  rules
    .map(
      ({ userAgent, allow }) => `User-Agent: ${userAgent}\nAllow: ${allow}\n\n`,
    )
    .join("") + `Sitemap: ${sitemap}\n`;

export const sitemapXml = (entries: SitemapEntry[]) =>
  '<?xml version="1.0" encoding="UTF-8"?>\n' +
  '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
  entries
    .map(
      ({ url, lastModified }) =>
        `<url>\n<loc>${url}</loc>\n<lastmod>${lastModified.toISOString()}</lastmod>\n</url>\n`,
    )
    .join("") +
  "</urlset>\n";

/** Content-Type and Cache-Control Next sends with these files. */
export const SITE_FILE_CONTENT_TYPES = {
  robots: "text/plain",
  sitemap: "application/xml",
  manifest: "application/manifest+json",
} as const;

export const SITE_FILE_CACHE_CONTROL = "public, max-age=0, must-revalidate";
