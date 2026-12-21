/**
 * Type-level guard, checked by `bun check` (never run): packages/webhooks
 * compiles with exactOptionalPropertyTypes, so a possibly-undefined value in
 * an RQBv2 `where` is a type error (R1) in any shape the ast-grep rules
 * can't see. If the flag goes, these `@ts-expect-error`s fail.
 */
import type { Db } from "@agentset/db/drizzle";

export const r1 = (
  db: Db,
  organizationId: string | undefined,
  enabled: boolean,
) => {
  void db.query.webhook.findMany({
    // @ts-expect-error -- R1: may be undefined
    where: { organizationId },
  });
  void db.query.webhook.findMany({
    // @ts-expect-error -- R1: in a ternary branch
    where: enabled ? { organizationId } : { id: "wh_1" },
  });
  const webhooks = db.query.webhook;
  void webhooks.findFirst({
    // @ts-expect-error -- R1: through an aliased query object
    where: { organizationId },
  });
};
