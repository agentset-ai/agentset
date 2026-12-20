import type { Hosting } from "@agentset/db/types";
import { db } from "@agentset/db/client";

import type { HostingLookup } from "./resolve";
import { checkHostingAccess } from "./access";
import { normalizeHost } from "./normalize-host";

/** A hosting by id (a Next route param), custom domain or slug. */
export type HostingPageLookup = HostingLookup | { mode: "id"; value: string };

const where = ({ mode, value }: HostingPageLookup) => {
  switch (mode) {
    case "id":
      return { id: value };
    case "domain":
      return { domain: { slug: value } };
    case "slug":
      return { slug: value };
  }
};

export type HostingPage = Hosting & {
  namespace: { organization: { name: string } };
};

/**
 * The hosting a page renders, read from the database on every call, never
 * from the route cache: the access fields it returns decide what the page
 * shows, so an update takes effect on the next request. Includes the
 * organization name (the metadata title fallback).
 */
export const findHostingPage = async (
  lookup: HostingPageLookup,
): Promise<HostingPage | null> => {
  const value =
    lookup.mode === "domain" ? normalizeHost(lookup.value) : lookup.value;
  if (!value) return null;

  return await db.hosting.findFirst({
    where: where({ mode: lookup.mode, value }),
    include: {
      namespace: { select: { organization: { select: { name: true } } } },
    },
  });
};

/**
 * What a hosting page shows: its content, the login page (no usable
 * session) or the not-allowed page (signed in, not allowed).
 */
export type HostingPageAccess = "ok" | "login" | "not-allowed";

/**
 * F2 on a freshly read hosting: a protected hosting needs a signed-in user
 * on its access lists or in its organization. The user is loaded only for
 * protected hostings.
 */
export const getHostingPageAccess = async (
  hosting: Pick<
    HostingPage,
    "protected" | "namespaceId" | "allowedEmails" | "allowedEmailDomains"
  >,
  loadUser: () => Promise<{ id: string; email: string } | null>,
): Promise<HostingPageAccess> => {
  if (!hosting.protected) return "ok";

  const user = await loadUser();
  if (!user) return "login";

  const access = {
    namespaceId: hosting.namespaceId,
    // a NULL text[] reads as [] (as Prisma reads it)
    allowedEmails: hosting.allowedEmails ?? [],
    allowedEmailDomains: hosting.allowedEmailDomains ?? [],
  };
  return (await checkHostingAccess(access, user)) ? "ok" : "not-allowed";
};
