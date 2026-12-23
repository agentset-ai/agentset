import { drizzleDb } from "@agentset/db/client";
import { whereOf } from "@agentset/db/drizzle";

/** Whether the user is a member of the organization of the namespace. */
export const isNamespaceMember = async ({
  userId,
  namespaceId,
}: {
  userId: string;
  namespaceId: string;
}) => {
  const member = await drizzleDb.query.member.findFirst({
    where: whereOf({
      userId,
      organization: { namespaces: { id: namespaceId } },
    }),
    columns: { id: true },
  });

  return !!member;
};
