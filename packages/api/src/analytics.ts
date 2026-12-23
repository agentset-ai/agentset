import { waitUntil } from "@vercel/functions";
import { PostHog } from "posthog-node";

import { prefixId, REGION_FEATURES } from "@agentset/utils";

import { env } from "./env";

const posthog =
  REGION_FEATURES.productAnalytics && env.NEXT_PUBLIC_POSTHOG_KEY
    ? new PostHog(env.NEXT_PUBLIC_POSTHOG_KEY, {
        host: "https://us.i.posthog.com",
      })
    : null;

type Organization = {
  id: string;
  name: string;
  plan: string;
};

export const identifyOrganization = ({ id, name, plan }: Organization) => {
  if (!posthog) return;
  posthog.groupIdentify({
    groupType: "organization",
    groupKey: id,
    properties: { name, plan },
    distinctId: `api:${prefixId(id, "org_")}`,
  });
};

export const logServerEvent = (
  event: string,
  {
    organization,
    routeName,
    request,
    pathname,
    response,
  }: {
    organization: Organization;
    routeName: string;
    request?: Request;
    /** logged instead of the request URL's pathname */
    pathname?: string;
    response?: Response;
  },
  properties?: {
    tenantId?: string;
    namespaceId?: string;
  } & Record<string, any>,
) => {
  if (!posthog) return;
  posthog.capture({
    distinctId: `api:${prefixId(organization.id, "org_")}`,
    event,
    properties: {
      ...properties,
      routeName,
      ...(request
        ? {
            pathname: pathname ?? new URL(request.url).pathname,
            method: request.method,
          }
        : {}),
      ...(response ? { statusCode: response.status } : {}),
    },
    groups: {
      organization: organization.id,
    },
  });
};

export const flushServerEvents = () => {
  if (!posthog) return;
  return waitUntil(posthog.shutdown().catch((err) => console.error(err)));
};
