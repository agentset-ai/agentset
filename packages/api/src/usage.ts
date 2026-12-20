import { waitUntil } from "@vercel/functions";

import { db } from "@agentset/db/client";

export const incrementSearchUsage = (namespaceId: string, queries: number) => {
  // track usage
  waitUntil(
    (async () => {
      await db.namespace.update({
        where: {
          id: namespaceId,
        },
        data: {
          organization: {
            update: {
              searchUsage: { increment: queries },
            },
          },
        },
      });
    })(),
  );
};

/** One search against the organization's `searchLimit`, after the response. */
export const incrementOrganizationSearchUsage = (organizationId: string) => {
  waitUntil(
    (async () => {
      await db.organization.update({
        where: { id: organizationId },
        data: { searchUsage: { increment: 1 } },
      });
    })(),
  );
};
