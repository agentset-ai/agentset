import { eq } from "drizzle-orm";
import { nanoid } from "nanoid";

import { drizzleDb } from "@agentset/db/client";
import { hosting as hostingTable, whereOf } from "@agentset/db/drizzle";

import { AgentsetApiError } from "../../errors";

export const enableHosting = async ({
  namespaceId,
}: {
  namespaceId: string;
}) => {
  const namespace = await drizzleDb.query.namespace.findFirst({
    where: whereOf({ id: namespaceId }),
    columns: { id: true, slug: true, name: true },
    with: { hosting: { columns: { id: true } } },
  });

  if (!namespace) {
    throw new AgentsetApiError({
      code: "not_found",
      message: "Namespace not found",
    });
  }

  if (namespace.hosting) {
    throw new AgentsetApiError({
      code: "conflict",
      message: "Hosting is already enabled for this namespace",
    });
  }

  let slug = `${namespace.slug}-${nanoid(10)}`;
  while (
    (await drizzleDb.$count(hostingTable, eq(hostingTable.slug, slug))) > 0
  ) {
    slug = `${namespace.slug}-${nanoid(10)}`;
  }

  const [hosting] = await drizzleDb
    .insert(hostingTable)
    .values({
      namespaceId: namespace.id,
      title: namespace.name,
      slug,
      // null = track Agentset's default prompt; pinning the default text
      // verbatim would freeze a snapshot that misses future prompt updates
      systemPrompt: null,
    })
    .returning();
  return hosting!;
};
