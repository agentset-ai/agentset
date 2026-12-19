/**
 * The public procedures served over REST (and, from L2-11, RPC), built with
 * `pub` (orpc/base.ts). Empty until the cutover PRs (L2-06, L2-07) move each
 * operation here and delete its legacy route file. While a legacy route file
 * exists, Next routes its path there, so the REST catch-all only answers
 * what legacy doesn't (unknown paths: M-1).
 */
export const publicRouter = {};
