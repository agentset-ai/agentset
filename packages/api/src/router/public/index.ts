import { documents } from "./documents";
import { hosting } from "./hosting";
import { ingestJobs } from "./ingest-jobs";
import { namespaces } from "./namespaces";
import { search } from "./search";
import { uploads } from "./uploads";

/**
 * The public procedures served over REST (and, from L2-11, RPC), built with
 * `pub` (orpc/base.ts): all 25 of the contract (L2-06: namespaces + search;
 * L2-07: the rest). No legacy route file is left, so the REST catch-all
 * serves every public path.
 */
export const publicRouter = {
  namespaces,
  search,
  ingestJobs,
  documents,
  uploads,
  hosting,
};
