import type { Metadata } from "next";

import type { PageKey } from "./seo";
import { APP_DOMAIN } from "./constants";
import {
  DEFAULT_DESCRIPTION,
  DEFAULT_IMAGE,
  PAGE_META,
  pageTitle,
} from "./seo";

export function constructMetadata({
  title,
  fullTitle,
  description = DEFAULT_DESCRIPTION,
  image = DEFAULT_IMAGE,
  video,
  icons,
  url,
  canonicalUrl,
  noIndex = false,
  manifest,
}: {
  title?: string;
  fullTitle?: string;
  description?: string;
  image?: string | null;
  video?: string | null;
  icons?: Metadata["icons"];
  url?: string;
  canonicalUrl?: string;
  noIndex?: boolean;
  manifest?: string | URL | null;
} = {}): Metadata {
  return {
    title: fullTitle || pageTitle(title),
    description,
    icons: icons || [
      {
        rel: "apple-touch-icon",
        sizes: "32x32",
        url: "/icons/apple-touch-icon.png",
      },
      {
        rel: "icon",
        type: "image/png",
        sizes: "32x32",
        url: "/icons/favicon-32x32.png",
      },
      {
        rel: "icon",
        type: "image/png",
        sizes: "16x16",
        url: "/icons/favicon-16x16.png",
      },
    ],
    openGraph: {
      title,
      description,
      ...(image && {
        images: image,
      }),
      url,
      ...(video && {
        videos: video,
      }),
    },
    twitter: {
      title,
      description,
      ...(image && {
        card: "summary_large_image",
        images: [image],
      }),
      ...(video && {
        player: video,
      }),
    },
    // icons,
    metadataBase: new URL(APP_DOMAIN),
    ...((url || canonicalUrl) && {
      alternates: {
        canonical: url || canonicalUrl,
      },
    }),
    ...(noIndex && {
      robots: {
        index: false,
        follow: false,
      },
    }),
    ...(manifest && {
      manifest,
    }),
  };
}

/** A page's `metadata` export (the Start route `head()` is `pageHead`). */
export const pageMetadata = (page: PageKey): Metadata => {
  const { title, plain } = PAGE_META[page];
  return plain ? { title } : constructMetadata({ title });
};
