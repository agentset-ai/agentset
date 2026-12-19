import type * as TriggerSdk from "@trigger.dev/sdk";
import { afterEach, describe, expect, it, vi } from "vitest";

import type * as JobsModule from "@agentset/jobs";

const mocks = vi.hoisted(() => ({ trigger: vi.fn() }));

vi.mock("@trigger.dev/sdk", async (importOriginal) => ({
  ...(await importOriginal<typeof TriggerSdk>()),
  tasks: { trigger: mocks.trigger },
}));

vi.mock("@agentset/webhooks/event-store", () => ({
  storeWebhookEventPayload: vi.fn(),
}));

// same checks as the real plan helpers, without their env
vi.mock("@agentset/stripe/plans", () => ({
  isEnterprisePlan: (plan: string) => plan.toLowerCase() === "enterprise",
  isProPlan: (plan: string) => plan.toLowerCase() === "pro",
}));

type Jobs = typeof JobsModule;

const triggers: [string, (jobs: Jobs, plan: string) => Promise<unknown>][] = [
  [
    "ingestion",
    (jobs, plan) =>
      jobs.triggerIngestionJob(
        { jobId: "job_1", organizationId: "org_1" },
        plan,
      ),
  ],
  [
    "re-ingestion",
    (jobs, plan) => jobs.triggerReIngestJob({ jobId: "job_1" }, plan),
  ],
  [
    "sample namespace",
    (jobs, plan) =>
      jobs.triggerSeedDemoNamespace(
        {
          namespaceId: "ns_1",
          organizationId: "org_1",
          templateId: "academic-research",
        },
        plan,
      ),
  ],
];

const priorityFor = async (
  trigger: (jobs: Jobs, plan: string) => Promise<unknown>,
  plan: string,
) => {
  mocks.trigger.mockClear();
  const jobs = await import("@agentset/jobs");
  await trigger(jobs, plan);

  const options = mocks.trigger.mock.calls[0]?.[2] as { priority?: number };
  return options.priority;
};

afterEach(() => {
  vi.clearAllMocks();
});

describe("job priority by plan", () => {
  it.each(triggers)(
    "runs %s jobs of enterprise, then pro, then free plans first",
    async (_name, trigger) => {
      const enterprise = await priorityFor(trigger, "enterprise");
      const pro = await priorityFor(trigger, "pro");
      const free = await priorityFor(trigger, "free");

      expect(enterprise).toBe(3600 * 48);
      expect(pro).toBe(3600 * 24);
      expect(free).toBe(3600 * 16);
    },
  );

  it("reads plan names regardless of case", async () => {
    const [, trigger] = triggers[0]!;

    expect(await priorityFor(trigger, "Enterprise")).toBe(3600 * 48);
  });
});
