/**
 * Page metadata shared by Next (`constructMetadata`, ./metadata.ts) and
 * TanStack Start (`constructHead`, route `head()`). Framework-free.
 */
export const DEFAULT_DESCRIPTION =
  "The open-source RAG platform: built-in citations, deep research, 22+ file formats, partitions, MCP server, and more.";

export const DEFAULT_IMAGE = "https://agentset.ai/og/cover.png";

/** The document title of a page titled `title`. */
export const pageTitle = (title?: string) =>
  title ? `${title} | Agentset` : "Agentset Console";

export interface HeadInput {
  title?: string;
  description?: string;
  image?: string | null;
  /** icon URL; the app's icons otherwise */
  icon?: string;
}

const APP_ICONS = [
  {
    rel: "apple-touch-icon",
    sizes: "32x32",
    href: "/icons/apple-touch-icon.png",
  },
  {
    rel: "icon",
    type: "image/png",
    sizes: "32x32",
    href: "/icons/favicon-32x32.png",
  },
  {
    rel: "icon",
    type: "image/png",
    sizes: "16x16",
    href: "/icons/favicon-16x16.png",
  },
];

/** A route `head()`, with the tags `constructMetadata` gives Next. */
export const constructHead = ({
  title,
  description = DEFAULT_DESCRIPTION,
  image = DEFAULT_IMAGE,
  icon,
}: HeadInput = {}) => ({
  meta: [
    { title: pageTitle(title) },
    { name: "description", content: description },
    ...(title ? [{ property: "og:title", content: title }] : []),
    { property: "og:description", content: description },
    ...(image ? [{ property: "og:image", content: image }] : []),
    ...(image
      ? [{ name: "twitter:card", content: "summary_large_image" }]
      : []),
    ...(title ? [{ name: "twitter:title", content: title }] : []),
    { name: "twitter:description", content: description },
    ...(image ? [{ name: "twitter:image", content: image }] : []),
  ],
  links: icon ? [{ rel: "icon", href: icon }] : APP_ICONS,
});
