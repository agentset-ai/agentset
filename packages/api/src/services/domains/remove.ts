import { db } from "@agentset/db/client";

import { removeDomainFromVercel } from "../../domains/remove-domain";
import { AgentsetApiError } from "../../errors";
import { expireHostingCache } from "../../hosting/cache";
import { domainNotFound, hostingNotFound } from "./errors";
import { getHostingWithDomain } from "./get";

/** I23: removes the hosting's custom domain, from the Vercel project too. */
export const removeDomain = async ({
  namespaceId,
}: {
  namespaceId: string;
}) => {
  const hosting = await getHostingWithDomain({ namespaceId });
  if (!hosting) throw hostingNotFound();
  const { domain } = hosting;
  if (!domain) throw domainNotFound();

  const vercelResponse = await removeDomainFromVercel(domain.slug);
  // ignore not_found error
  if (vercelResponse.error && vercelResponse.error.code !== "not_found") {
    throw new AgentsetApiError({
      code: "unprocessable_entity",
      message: vercelResponse.error.message,
    });
  }

  await db.domain.delete({ where: { id: domain.id } });

  // K10: a removed domain stops serving the hosting on the next request
  await expireHostingCache(hosting.id, { domains: [domain.slug] });

  return { success: true as const };
};
