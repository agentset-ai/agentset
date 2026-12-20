import { db } from "@agentset/db/client";

import { getConfigResponse } from "../../domains/get-config-response";
import { getDomainResponse } from "../../domains/get-domain-response";
import { verifyDomain } from "../../domains/verify-domain";
import { domainNotFound, hostingNotFound } from "./errors";
import { getHostingWithDomain } from "./get";

export type DomainVerificationStatus =
  | "Valid Configuration"
  | "Invalid Configuration"
  | "Conflicting DNS Records"
  | "Pending Verification"
  | "Domain Not Found"
  | "Unknown Error";

const result = <R>(status: DomainVerificationStatus, response: R) => ({
  status,
  response,
});

/**
 * I21: the custom domain's status with Vercel. Not only a read: a pending
 * domain is verified on the way, and a configured one has `verified` and
 * `lastChecked` recorded (the dashboard polls it).
 */
export const checkDomainStatus = async ({
  namespaceId,
}: {
  namespaceId: string;
}) => {
  const hosting = await getHostingWithDomain({ namespaceId });
  if (!hosting) throw hostingNotFound();
  const { domain } = hosting;
  if (!domain) throw domainNotFound();

  const [domainJson, configJson] = await Promise.all([
    getDomainResponse(domain.slug),
    getConfigResponse(domain.slug),
  ]);

  if (domainJson.error?.code === "not_found") {
    // domain not found on Vercel project
    return result("Domain Not Found", { configJson, domainJson });
  } else if (domainJson.error) {
    return result("Unknown Error", { configJson, domainJson });
  }

  // Domain has DNS conflicts
  if (configJson.conflicts && configJson.conflicts.length > 0) {
    return result("Conflicting DNS Records", { configJson, domainJson });
  }

  // If domain is not verified, we try to verify now
  if (!domainJson.verified) {
    const verificationJson = await verifyDomain(domain.slug);
    // verified just now, or still pending
    return result(
      verificationJson.verified
        ? "Valid Configuration"
        : "Pending Verification",
      { configJson, domainJson, verificationJson },
    );
  }

  const verified = !configJson.misconfigured;
  const prismaResponse = await db.domain.update({
    where: { id: domain.id },
    data: { verified, lastChecked: new Date() },
  });

  return result(verified ? "Valid Configuration" : "Invalid Configuration", {
    configJson,
    domainJson,
    prismaResponse,
  });
};
