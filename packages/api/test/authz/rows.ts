/**
 * One G-authz row per procedure of the app router (src/router): who may
 * call it and with which input. authz.test.ts fails for a procedure
 * without a row, a row without a procedure, and a row whose minRole or
 * scope differs from the procedure's.
 *
 * P1–P8 (L2-06); P9–P25 land with L2-07.
 */
import type { Rows } from "./matrix";
import { VECTOR_STORE_KEY } from "./world";

const namespaceInput = ({ namespaceId }: { namespaceId: string }) => ({
  namespaceId,
});

export const rows: Rows = {
  // P1
  "public.namespaces.list": { scope: "organization", minRole: "member" },
  // P2: a BYO store both regions accept; EU stores it, so its key must come
  // back masked (S-4)
  "public.namespaces.create": {
    scope: "organization",
    minRole: "admin",
    input: () => ({
      name: "Authz created",
      slug: "authz-created",
      vectorStoreConfig: {
        provider: "TURBOPUFFER",
        apiKey: VECTOR_STORE_KEY,
        region: "aws-eu-central-1",
      },
    }),
  },
  // P3
  "public.namespaces.get": {
    scope: "namespace",
    minRole: "member",
    input: namespaceInput,
  },
  // P4
  "public.namespaces.update": {
    scope: "namespace",
    minRole: "admin",
    input: (ids) => ({ ...namespaceInput(ids), name: "Authz renamed" }),
  },
  // P5 (hidden PUT alias, B-9)
  "public.namespaces.updatePut": {
    scope: "namespace",
    minRole: "admin",
    input: (ids) => ({ ...namespaceInput(ids), name: "Authz renamed" }),
  },
  // P6
  "public.namespaces.delete": {
    scope: "namespace",
    minRole: "admin",
    input: namespaceInput,
  },
  // P7
  "public.namespaces.warmUp": {
    scope: "namespace",
    minRole: "member",
    input: namespaceInput,
  },
  // P8
  "public.search.execute": {
    scope: "namespace",
    minRole: "member",
    input: (ids) => ({
      ...namespaceInput(ids),
      query: "authz search",
      rerank: false,
    }),
  },
};
