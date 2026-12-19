import type { Recording } from "./types";

/**
 * Intentional differences from a golden, each allowed by a decision. They
 * apply to every target: a decision can land in the legacy handlers before
 * cutover (cutover.json), and the goldens stay the recorded baseline.
 *
 * `case`: `<op>/<case>` (both regions) or `<region>/<op>/<case>`.
 * `decision`: the decision register id that allows the change (e.g. "B-1").
 * `patch`: edits a copy of the golden's recording; the rest of the golden
 * still applies. Preferred over `expected`.
 * `expected`: replaces the golden's `response` and/or `sideEffects` (whole
 * values, normalized like goldens), applied after `patch`.
 */
export interface Override {
  case: string;
  decision: string;
  patch?: (golden: Recording) => Recording;
  expected?: Partial<Recording>;
}

interface TriggerRun {
  options: Record<string, unknown> | null;
}

// PO Q13 (L1-06): enterprise ingest jobs get the highest queue priority
// (48 h): `priority: 172800` on the Trigger run, right after `tags` (key
// order as sent: stableJson keeps it).
const enterprisePriority = (golden: Recording): Recording => {
  const [run] = golden.sideEffects.trigger as [TriggerRun];
  const { tags, ...rest } = run.options ?? {};
  run.options = { tags, priority: 172800, ...rest };
  return golden;
};

export const overrides: Override[] = [
  {
    case: "us/createIngestJob/enterprise",
    decision: "PO-Q13",
    patch: enterprisePriority,
  },
  {
    case: "eu/createIngestJob/enterprise",
    decision: "PO-Q13",
    patch: enterprisePriority,
  },
];
