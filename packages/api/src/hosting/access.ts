import { db } from "@agentset/db/client";
import { isEuRegion, logError } from "@agentset/utils";

import type { ResolvedHosting } from "./resolve";
import { isNamespaceMember } from "../services/hosting/member";

/** Whether the email is on the hosting's allowed emails or email domains. */
export const isAllowedHostingEmail = (
  {
    allowedEmails,
    allowedEmailDomains,
  }: { allowedEmails: string[]; allowedEmailDomains: string[] },
  email: string,
) => {
  const emailDomain = email.split("@")[1] ?? "";
  return (
    allowedEmails.includes(email) || allowedEmailDomains.includes(emailDomain)
  );
};

/**
 * Whether a user may open a protected hosting, read from the database: the
 * user's email is allowed, or they are a member of the hosting's
 * organization. Unknown hostings and users have no access.
 */
export const hasHostingAccess = async ({
  hostingId,
  userId,
}: {
  hostingId: string;
  userId: string;
}) => {
  const [hosting, user] = await Promise.all([
    db.hosting.findUnique({
      where: { id: hostingId },
      select: {
        allowedEmailDomains: true,
        allowedEmails: true,
        namespaceId: true,
      },
    }),
    db.user.findUnique({
      where: { id: userId },
      select: { email: true },
    }),
  ]);

  if (!hosting || !user) return false;
  if (isAllowedHostingEmail(hosting, user.email)) return true;

  // members of the organization can always access its hostings
  return isNamespaceMember({ userId, namespaceId: hosting.namespaceId });
};

/**
 * Whether a signed-in user may open a protected hosting, given its access
 * lists: the user's email is allowed, or they are a member of the hosting's
 * organization. A check that fails denies access.
 */
export const checkHostingAccess = async (
  hosting: {
    namespaceId: string;
    allowedEmails: string[];
    allowedEmailDomains: string[];
  },
  user: { id: string; email: string },
) => {
  try {
    if (isAllowedHostingEmail(hosting, user.email)) return true;

    // members of the organization can always access its hostings
    return await isNamespaceMember({
      userId: user.id,
      namespaceId: hosting.namespaceId,
    });
  } catch (error) {
    logError("Failed to check hosting access", error);
    return false;
  }
};

/**
 * F2: whether a signed-in user may open a protected hosting resolved by
 * `resolveHosting`. US checks the cached access lists, then membership; EU
 * (whose cache holds no access lists) reads everything from the database.
 * A check that fails denies access.
 */
export const canAccessHosting = async (
  hosting: ResolvedHosting,
  user: { id: string; email: string },
) => {
  if (isEuRegion || !("allowedEmails" in hosting)) {
    try {
      return await hasHostingAccess({ hostingId: hosting.id, userId: user.id });
    } catch (error) {
      logError("Failed to check hosting access", error);
      return false;
    }
  }

  return checkHostingAccess(hosting, user);
};
