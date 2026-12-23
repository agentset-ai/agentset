import { drizzleDb } from "@agentset/db/client";
import { escapeLike, whereOf } from "@agentset/db/drizzle";
import { isEuRegion } from "@agentset/utils";

import type { AgentsetApiError } from "../errors";
import { env } from "../env";

export const validDomainRegex = new RegExp(
  /^([a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,}$/,
);
export const isValidDomain = (domain: string) => {
  return validDomainRegex.test(domain);
};

const agentsetDomainRegex = /^(agentset\.ai|.*\.agentset\.ai)$/i;

// agentset.ai and its subdomains are reserved for Agentset's own hosts
export const isReservedDomain = (domain: string) =>
  isEuRegion && agentsetDomainRegex.test(domain);

/** Domain names are stored as hosts are looked up: trimmed, lowercase. */
export const normalizeDomain = (domain: string) => domain.trim().toLowerCase();

// in any case: rows stored before names were lowercased count too (ILIKE
// with the wildcards escaped = Prisma's `equals` + `mode: "insensitive"`)
export const domainExists = async (domain: string) => {
  const response = await drizzleDb.query.domain.findFirst({
    where: whereOf({ slug: { ilike: escapeLike(domain) } }),
    columns: { slug: true },
  });

  return !!response;
};

export const validateDomain = async (
  domain: string,
): Promise<
  { error: null } | { error: string; code: AgentsetApiError["code"] }
> => {
  if (!domain || typeof domain !== "string") {
    return { error: "Missing domain", code: "unprocessable_entity" };
  }

  if (!isValidDomain(domain)) {
    return { error: "Invalid domain", code: "unprocessable_entity" };
  }

  if (isReservedDomain(domain)) {
    return {
      error: "agentset.ai domains can't be used as custom domains.",
      code: "unprocessable_entity",
    };
  }

  const exists = await domainExists(domain);
  if (exists) {
    return { error: "Domain is already in use.", code: "conflict" };
  }

  return { error: null };
};

export const callVercelApi = async <T>(
  path: string,
  method: "GET" | "POST" | "DELETE",
  body?: any,
) => {
  const url = new URL(`https://api.vercel.com${path}`);
  const searchParams = url.searchParams;
  searchParams.set("teamId", env.VERCEL_TEAM_ID);

  const response = await fetch(url.toString(), {
    method,
    headers: {
      Authorization: `Bearer ${env.VERCEL_API_TOKEN}`,
      ...(method !== "DELETE" && {
        "Content-Type": "application/json",
      }),
    },
    ...(!!body && {
      body: JSON.stringify(body),
    }),
  });

  return response.json() as Promise<T>;
};
