import { logError } from "@agentset/utils";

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
 * Whether a signed-in user may open a protected hosting, given its access
 * lists as just read from the database (findHostingPage, never a cache):
 * the user's email is allowed, or they are a member of the hosting's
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
