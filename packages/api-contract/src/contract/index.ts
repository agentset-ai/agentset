import { documents } from "./documents";
import { hosting } from "./hosting";
import { ingestJobs } from "./ingest-jobs";
import { namespaces } from "./namespaces";
import { search } from "./search";
import { uploads } from "./uploads";

/** The public REST API: 23 documented operations + 2 hidden PUT aliases. */
export const contract = {
  namespaces,
  search,
  ingestJobs,
  documents,
  uploads,
  hosting,
};

export type Contract = typeof contract;

export type {
  ContractMeta,
  ContractProcedureEntry,
  Envelope,
  LegacyMeta,
  MemberRole,
  PreValidationCheck,
  ProcedureScope,
} from "./base";
export { getLegacy, listProcedures, MEMBER_ROLES } from "./base";
