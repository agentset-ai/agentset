import type { Region } from "@agentset/test-utils/region";

import type { ApiRequest } from "../harness/legacy";

/** API keys of the contract world (see world.ts), one per seeded org. */
export type KeyAlias =
  | "pro"
  | "free"
  | "full"
  | "one"
  | "limited"
  | "enterprise"
  | "other";

/**
 * Who calls: a world key, no Authorization header (`null`), a well-formed key
 * of this region that doesn't exist, a key issued by the other region, or a
 * raw header value (`{key:<alias>}` in it becomes that region's key).
 */
export type CaseAuth =
  | KeyAlias
  | null
  | "unknownKey"
  | "otherRegion"
  | { header: string };

export interface CaseRequest extends Omit<ApiRequest, "headers"> {
  /** Defaults to "pro". */
  auth?: CaseAuth;
  headers?: Record<string, string>;
}

export interface ContractCase extends CaseRequest {
  /** kebab-case, unique per operation: the golden file name. */
  name: string;
  title: string;
  /** Defaults to both. */
  regions?: Region[];
  /** Decision register id or research note this case pins (B-4, R:PA §8#9). */
  ref?: string;
  /** Extra state on top of the world (DB rows, fakes). */
  setup?: (ctx: { region: Region }) => Promise<void> | void;
  /**
   * Requests sent first (same case, same caches); only their side effects
   * before the recorded request are excluded from the golden.
   */
  prime?: CaseRequest[];
}

export interface OperationCases {
  /** OpenAPI operationId, or `<operationId>Put` for the hidden PUT aliases. */
  op: string;
  cases: ContractCase[];
}

export type Target = "legacy" | "orpc";

/** What a case produced, after normalize(). */
export interface Recording {
  response: {
    status: number;
    headers: Record<string, string>;
    body?: unknown;
    bodyText?: string;
  };
  sideEffects: Record<string, unknown>;
}

export interface Golden extends Recording {
  op: string;
  case: string;
  title: string;
  region: Region;
  ref?: string;
  request: {
    method: string;
    path: string;
    headers: Record<string, string>;
    body?: unknown;
  };
}
