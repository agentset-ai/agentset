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
    // Next: without a title of their own, these take the document title
    { property: "og:title", content: title ?? pageTitle() },
    { property: "og:description", content: description },
    ...(image ? [{ property: "og:image", content: image }] : []),
    ...(image
      ? [{ name: "twitter:card", content: "summary_large_image" }]
      : []),
    { name: "twitter:title", content: title ?? pageTitle() },
    { name: "twitter:description", content: description },
    ...(image ? [{ name: "twitter:image", content: image }] : []),
  ],
  links: icon ? [{ rel: "icon", href: icon }] : APP_ICONS,
});

interface PageMeta {
  title: string;
  /**
   * The title is the document title as is (Next `metadata: { title }`,
   * which the Open Graph and Twitter titles take too), everything else
   * comes from the root; otherwise the page gets the full set of
   * `constructMetadata({ title })`, " | Agentset" appended.
   */
  plain?: boolean;
}

const PAGES = {
  login: { title: "Login", plain: true },
  createOrganization: { title: "Create Organization", plain: true },
  hostingLogin: { title: "Login", plain: true },
  profile: { title: "Profile | General", plain: true },
  profileSecurity: { title: "Profile | Security", plain: true },
  settings: { title: "Settings" },
  apiKeys: { title: "API Keys" },
  organizationDanger: { title: "Danger" },
  namespaceDanger: { title: "Danger" },
  team: { title: "Team" },
  webhooks: { title: "Webhooks" },
  billing: { title: "Billing" },
} satisfies Record<string, PageMeta>;

export type PageKey = keyof typeof PAGES;

/**
 * The pages with metadata of their own: Next `metadata` exports
 * (`pageMetadata`, ./metadata.ts) and Start route `head()`s (`pageHead`).
 */
export const PAGE_META: Record<PageKey, PageMeta> = PAGES;

/**
 * A page's route `head()`. Below the root, whose defaults (description,
 * images, icons) the page's tags replace by name.
 */
export const pageHead = (page: PageKey) => {
  const { title, plain } = PAGE_META[page];
  return {
    meta: plain
      ? [
          { title },
          { property: "og:title", content: title },
          { name: "twitter:title", content: title },
        ]
      : constructHead({ title }).meta,
  };
};
