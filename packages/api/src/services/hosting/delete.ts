import { waitUntil } from "@vercel/functions";
import { eq } from "drizzle-orm";

import { drizzleDb } from "@agentset/db/client";
import { hosting as hostingTable, whereOf } from "@agentset/db/drizzle";
import { deleteAsset } from "@agentset/storage";

import { env } from "../../env";
import { AgentsetApiError } from "../../errors";
import { expireHostingCache } from "../../hosting/cache";

const notEnabled = () =>
  new AgentsetApiError({
    code: "not_found",
    message: "Hosting is not enabled for this namespace",
  });

/**
 * Deletes the namespace's hosting (its domain row goes with it, FK
 * cascade); none → 404. The domain's name is read in the same transaction,
 * for the cache.
 */
export const deleteHosting = async ({
  namespaceId,
}: {
  namespaceId: string;
}) => {
  const hosting = await drizzleDb.transaction(async (tx) => {
    const found = await tx.query.hosting.findFirst({
      where: whereOf({ namespaceId }),
      columns: { id: true, slug: true, logo: true },
      with: { domain: { columns: { slug: true } } },
    });
    if (!found) return null;

    const deleted = await tx
      .delete(hostingTable)
      .where(eq(hostingTable.id, found.id))
      .returning({ id: hostingTable.id });
    // deleted meanwhile: as if it were never there
    return deleted.length > 0 ? found : null;
  });
  if (!hosting) throw notEnabled();

  // K6/K7: the next request finds no hosting
  await expireHostingCache(hosting.id, {
    slugs: [hosting.slug],
    domains: [hosting.domain?.slug],
  });

  // Delete logo if it exists
  if (hosting.logo) {
    waitUntil(deleteAsset(hosting.logo.replace(`${env.ASSETS_S3_URL}/`, "")));
  }
};
