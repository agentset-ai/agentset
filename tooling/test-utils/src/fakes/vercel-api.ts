import type { FetchHandler } from "./fetch";
import { json } from "./fetch";
import { globalSlot } from "./state";

export interface VercelApiRequest {
  method: string;
  path: string;
  body: unknown;
}

/**
 * Vercel REST API (project domains) as used by apps/web/src/lib/domains.
 * Domains added through it are tracked; `verified` flips with `verify`.
 */
export const vercelApiFake = globalSlot("vercelApi", () => ({
  requests: [] as VercelApiRequest[],
  domains: new Map<string, { verified: boolean }>(),
  misconfigured: new Set<string>(),
  reset() {
    this.requests = [];
    this.domains.clear();
    this.misconfigured.clear();
  },
}));

const verification = (name: string) => [
  {
    type: "TXT",
    domain: `_vercel.${name}`,
    value: "vc-domain-verify=test",
    reason: "pending_domain_verification",
  },
];

export const vercelApiHandler: FetchHandler = {
  host: "api.vercel.com",
  handle: async (request) => {
    const url = new URL(request.url);
    const body =
      request.method === "GET" || request.method === "DELETE"
        ? undefined
        : await request.json().catch(() => undefined);
    vercelApiFake.requests.push({
      method: request.method,
      path: url.pathname,
      body,
    });

    const projectDomains = /^\/v\d+\/projects\/[^/]+\/domains$/;
    const projectDomain = /^\/v\d+\/projects\/[^/]+\/domains\/([^/]+)$/;
    const verify = /^\/v\d+\/projects\/[^/]+\/domains\/([^/]+)\/verify$/;
    const config = /^\/v\d+\/domains\/([^/]+)\/config$/;

    if (request.method === "POST" && projectDomains.test(url.pathname)) {
      const name = String((body as { name?: string } | null)?.name ?? "");
      if (vercelApiFake.domains.has(name)) {
        return json(
          {
            error: {
              code: "domain_already_in_use",
              message: "Domain already in use",
            },
          },
          409,
        );
      }
      vercelApiFake.domains.set(name, { verified: false });
      return json({
        name,
        apexName: name,
        verified: false,
        verification: verification(name),
      });
    }
    let match = verify.exec(url.pathname);
    if (request.method === "POST" && match) {
      const name = decodeURIComponent(match[1]!);
      const domain = vercelApiFake.domains.get(name);
      if (domain) domain.verified = true;
      return json({ name, verified: !!domain });
    }
    match = projectDomain.exec(url.pathname);
    if (match) {
      const name = decodeURIComponent(match[1]!);
      const domain = vercelApiFake.domains.get(name);
      if (request.method === "DELETE") {
        vercelApiFake.domains.delete(name);
        return json({});
      }
      if (!domain)
        return json(
          { error: { code: "not_found", message: "Domain not found" } },
          404,
        );
      return json({
        name,
        apexName: name,
        verified: domain.verified,
        verification: domain.verified ? [] : verification(name),
      });
    }
    match = config.exec(url.pathname);
    if (match) {
      return json({
        misconfigured: vercelApiFake.misconfigured.has(
          decodeURIComponent(match[1]!),
        ),
      });
    }
    return json(
      { error: { code: "not_found", message: "Unknown endpoint" } },
      404,
    );
  },
};
