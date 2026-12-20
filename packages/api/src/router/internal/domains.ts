import { z } from "zod/v4";

import { internal } from "../../orpc/internal";
import { scopedNamespace } from "../../orpc/middleware/namespace";
import { addDomain } from "../../services/domains/add";
import { checkDomainStatus } from "../../services/domains/check-status";
import { getNamespaceDomain } from "../../services/domains/get";
import { removeDomain } from "../../services/domains/remove";

const namespaceInput = z.object({ namespaceId: z.string() });

/**
 * The custom domain of a namespace's hosting (the namespace must be
 * ACTIVE). Adding or removing one expires the hosting's routes (K10).
 */
const namespaceProcedure = internal.meta({ scope: "namespace" });

/** I20 (admins): sets the hosting's domain. */
const add = namespaceProcedure
  .meta({ minRole: "admin" })
  .input(namespaceInput.extend({ domain: z.string() }))
  .handler(({ input, context }) =>
    addDomain({
      namespaceId: scopedNamespace(context).id,
      domain: input.domain,
    }),
  );

/**
 * I21: the domain's status with Vercel; verifies a pending domain and
 * records the result, though the dashboard calls it as a query (polled).
 */
const checkStatus = namespaceProcedure
  .input(namespaceInput)
  .handler(({ context }) =>
    checkDomainStatus({ namespaceId: scopedNamespace(context).id }),
  );

/**
 * I22: the hosting's domain, or null (none, or hosting off). Kept out of
 * the public hosting output (RT-C14).
 */
const get = namespaceProcedure
  .input(namespaceInput)
  .handler(({ context }) =>
    getNamespaceDomain({ namespaceId: scopedNamespace(context).id }),
  );

/** I23 (admins): removes the hosting's domain. */
const remove = namespaceProcedure
  .meta({ minRole: "admin" })
  .input(namespaceInput)
  .handler(({ context }) =>
    removeDomain({ namespaceId: scopedNamespace(context).id }),
  );

export const domains = { add, checkStatus, get, remove };
