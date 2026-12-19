import type { Recording } from "./types";

/**
 * Intentional differences from a golden, used once an operation is cut over
 * (cutover.json) to a target that changes behaviour on purpose. While the
 * target is "legacy" the golden is expected as recorded.
 *
 * `case`: `<op>/<case>` (both regions) or `<region>/<op>/<case>`.
 * `decision`: the decision register id that allows the change (e.g. "B-1").
 * `expected`: replaces the golden's `response` and/or `sideEffects` (whole
 * values, normalized like goldens).
 */
export interface Override {
  case: string;
  decision: string;
  expected: Partial<Recording>;
}

export const overrides: Override[] = [];
