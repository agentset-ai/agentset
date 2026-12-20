import { eq } from "drizzle-orm";

import { drizzleDb } from "@agentset/db/client";
import {
  domain as domainTable,
  escapeLike,
  updateOrThrow,
  whereOf,
} from "@agentset/db/drizzle";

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

  // the project's entry stays while another row has the name in another
  // case (stored before names were lowercased)
  const shared = await drizzleDb.query.domain.findFirst({
    where: whereOf({
      id: { ne: domain.id },
      slug: { ilike: escapeLike(domain.slug) },
    }),
    columns: { id: true },
  });
  if (!shared) {
    const vercelResponse = await removeDomainFromVercel(domain.slug);
    // ignore not_found error
    if (vercelResponse.error && vercelResponse.error.code !== "not_found") {
      throw new AgentsetApiError({
        code: "unprocessable_entity",
        message: vercelResponse.error.message,
      });
    }
  }

  await updateOrThrow(
    drizzleDb
      .delete(domainTable)
      .where(eq(domainTable.id, domain.id))
      .returning({ id: domainTable.id }),
    "Domain not found",
  );

  // K10: a removed domain stops serving the hosting on the next request
  await expireHostingCache(hosting.id, { domains: [domain.slug] });

  return { success: true as const };
};
