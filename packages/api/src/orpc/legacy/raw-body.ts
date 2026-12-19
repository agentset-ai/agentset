import type { LegacyMeta } from "@agentset/api-contract";

import { AgentsetApiError } from "../../errors";

export const INVALID_JSON_MESSAGE =
  "Invalid JSON format in request body. Please ensure the request body is a valid JSON object.";

/** Marks a body that legacy would not have handed to zod as an object. */
export const BODY_STATE = Symbol.for("agentset.legacyBody");

export type BodyState =
  | { kind: "malformed" }
  | { kind: "empty" }
  | { kind: "non-object"; value: unknown };

interface WithBodyState {
  [BODY_STATE]?: BodyState;
}

/**
 * Legacy `parseRequestBody`: `JSON.parse` of the raw text whatever the
 * Content-Type. What legacy rejects or passes to zod as a non-object becomes
 * a marker for the body guard, which runs after auth so the legacy check
 * order holds.
 */
export function legacyDecodeBody(text: string): unknown {
  if (text === "") return { [BODY_STATE]: { kind: "empty" } };
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { [BODY_STATE]: { kind: "malformed" } };
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { [BODY_STATE]: { kind: "non-object", value: parsed } };
  }
  return parsed;
}

/**
 * Runs after auth, rate limit, tenant, namespace and role, before input
 * validation: 401/429/400 tenant/401 namespace win over 400 invalid JSON and
 * 422, as in legacy. Procedures without a documented body never read it.
 */
export async function legacyBodyGuard(
  legacy: LegacyMeta | undefined,
  rawInput: unknown,
) {
  const state = (rawInput as WithBodyState | undefined)?.[BODY_STATE];
  if (!legacy?.body || !state) return;
  if (state.kind === "malformed" || state.kind === "empty") {
    throw new AgentsetApiError({
      code: "bad_request",
      message: INVALID_JSON_MESSAGE,
    });
  }
  // JSON null, arrays and primitives reach zod in legacy: root-path 422
  const result = await legacy.body.safeParseAsync(state.value);
  if (!result.success) throw result.error;
}
