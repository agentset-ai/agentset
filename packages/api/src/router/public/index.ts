import { namespaces } from "./namespaces";
import { search } from "./search";

/**
 * The public procedures served over REST (and, from L2-11, RPC), built with
 * `pub` (orpc/base.ts). Each cutover PR moves operations here and deletes
 * their legacy route files (L2-06: namespaces + search; L2-07: the rest).
 * While a legacy route file exists, Next routes its path there, so the REST
 * catch-all answers only what legacy doesn't.
 */
export const publicRouter = {
  namespaces,
  search,
};
