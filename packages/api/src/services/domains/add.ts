import { drizzleDb } from "@agentset/db/client";
import { domain as domainTable } from "@agentset/db/drizzle";
import { isEuRegion } from "@agentset/utils";

import { addDomainToVercel } from "../../domains/add-domain";
import { isDomainOnProject } from "../../domains/get-domain-response";
import { normalizeDomain, validateDomain } from "../../domains/utils";
import { AgentsetApiError } from "../../errors";
import { expireHostingCache } from "../../hosting/cache";
import { hostingNotFound } from "./errors";
import { getHostingWithDomain } from "./get";

/**
 * I20: sets the custom domain of the namespace's hosting, on the Vercel
 * project too. The name is stored lowercase, and refused when any hosting
 * has it in any case. A domain already on another project is refused on
 * EU only.
 */
export const addDomain = async ({
  namespaceId,
  domain: input,
}: {
  namespaceId: string;
  domain: string;
}) => {
  const domain = normalizeDomain(input);
  const hosting = await getHostingWithDomain({ namespaceId });
  if (!hosting) throw hostingNotFound();
  if (hosting.domain) {
    throw new AgentsetApiError({
      code: "conflict",
      message: "You already set a domain",
    });
  }

  const valid = await validateDomain(domain);
  if (valid.error) {
    throw new AgentsetApiError({ code: "bad_request", message: valid.error });
  }

  const vercelResponse = await addDomainToVercel(domain);
  if (
    vercelResponse.error &&
    vercelResponse.error.code !== "domain_already_in_use" // ignore this error
  ) {
    throw new AgentsetApiError({
      code: "unprocessable_entity",
      message: vercelResponse.error.message,
    });
  }

  // a domain in use is accepted when it's already on this project
  if (
    isEuRegion &&
    vercelResponse.error?.code === "domain_already_in_use" &&
    !(await isDomainOnProject(domain))
  ) {
    throw new AgentsetApiError({
      code: "conflict",
      message: "Domain is already in use.",
    });
  }

  const [created] = await drizzleDb
    .insert(domainTable)
    .values({ hostingId: hosting.id, slug: domain })
    .returning({ slug: domainTable.slug, verified: domainTable.verified });

  // K10 (misses aren't cached, so the new domain resolves either way)
  await expireHostingCache(hosting.id, { domains: [domain] });

  return created!;
};
