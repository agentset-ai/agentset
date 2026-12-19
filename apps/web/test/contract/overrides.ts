import type { Recording } from "./types";

/**
 * Intentional differences from a golden, each allowed by a decision. They
 * apply to every target: a decision can land in the legacy handlers before
 * cutover (cutover.json), and the goldens stay the recorded baseline.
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

// PO Q13 (L1-06): enterprise ingest jobs get the highest queue priority
// (48 h). Golden side effects plus `priority: 172800` on the Trigger run
// (key order as sent: stableJson keeps it).
export const overrides: Override[] = [
  {
    case: "us/createIngestJob/enterprise",
    decision: "PO-Q13",
    expected: {
      sideEffects: {
        trigger: [
          {
            taskId: "trigger-ingestion-job",
            payload: {
              jobId: "<cuid:1>",
              organizationId: "orgenterprise",
            },
            options: {
              tags: ["job_<cuid:1>"],
              priority: 172800,
            },
          },
        ],
        webhooks: [],
        db: {
          created: [
            {
              table: "ingest_job",
              row: {
                id: "<cuid:1>",
                name: null,
                error: null,
                config: {
                  metadata: {
                    a: 1,
                  },
                  chunkSize: 512,
                },
                status: "QUEUED",
                payload: {
                  text: "hello world",
                  type: "TEXT",
                },
                failedAt: null,
                queuedAt: "<now>",
                tenantId: null,
                createdAt: "<now>",
                updatedAt: "<now>",
                externalId: null,
                completedAt: null,
                namespaceId: "nsenterprise",
                processingAt: null,
                preProcessingAt: null,
                workflowRunsIds: ["run_test_1"],
              },
            },
          ],
          updated: [
            {
              table: "organization",
              id: "orgenterprise",
              changes: {
                totalIngestJobs: [0, 1],
              },
            },
            {
              table: "namespace",
              id: "nsenterprise",
              changes: {
                updatedAt: ["2025-01-01T00:16:00", "<now>"],
                totalIngestJobs: [0, 1],
              },
            },
          ],
          deleted: [],
        },
        posthog: [
          {
            type: "groupIdentify",
            groupType: "organization",
            groupKey: "orgenterprise",
            properties: {
              name: "Enterprise Org",
              plan: "enterprise",
            },
            distinctId: "api:org_orgenterprise",
          },
          {
            type: "capture",
            distinctId: "api:org_orgenterprise",
            event: "api_request",
            properties: {
              namespaceId: "nsenterprise",
              routeName: "POST /v1/namespace/[namespaceId]/ingest-jobs",
              pathname: "/v1/namespace/nsenterprise/ingest-jobs",
              method: "POST",
              statusCode: 201,
            },
            groups: {
              organization: "orgenterprise",
            },
          },
        ],
        s3: [],
        cache: {
          revalidatedTags: [],
          expiredTags: [],
        },
        providers: [],
      },
    },
  },
  {
    case: "eu/createIngestJob/enterprise",
    decision: "PO-Q13",
    expected: {
      sideEffects: {
        trigger: [
          {
            taskId: "trigger-ingestion-job",
            payload: {
              jobId: "<cuid:1>",
              organizationId: "orgenterprise",
            },
            options: {
              tags: ["job_<cuid:1>"],
              priority: 172800,
              region: "eu-central-1",
            },
          },
        ],
        webhooks: [],
        db: {
          created: [
            {
              table: "ingest_job",
              row: {
                id: "<cuid:1>",
                name: null,
                error: null,
                config: {
                  metadata: {
                    a: 1,
                  },
                  chunkSize: 512,
                },
                status: "QUEUED",
                payload: {
                  text: "hello world",
                  type: "TEXT",
                },
                failedAt: null,
                queuedAt: "<now>",
                tenantId: null,
                createdAt: "<now>",
                updatedAt: "<now>",
                externalId: null,
                completedAt: null,
                namespaceId: "nsenterprise",
                processingAt: null,
                preProcessingAt: null,
                workflowRunsIds: ["run_test_1"],
              },
            },
          ],
          updated: [
            {
              table: "organization",
              id: "orgenterprise",
              changes: {
                totalIngestJobs: [0, 1],
              },
            },
            {
              table: "namespace",
              id: "nsenterprise",
              changes: {
                updatedAt: ["2025-01-01T00:16:00", "<now>"],
                totalIngestJobs: [0, 1],
              },
            },
          ],
          deleted: [],
        },
        posthog: [],
        s3: [],
        cache: {
          revalidatedTags: [],
          expiredTags: [],
        },
        providers: [],
      },
    },
  },
];
