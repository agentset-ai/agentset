import { z } from "zod/v4";

import { makeCodeSamples, ts } from "../openapi/code-samples";
import {
  jobIdPathSchema,
  namespaceIdPathSchema,
  tenantHeaderSchema,
} from "../openapi/params";
import {
  createIngestJobSchema,
  getIngestionJobsSchema,
  IngestJobSchema,
} from "../schemas/ingest-job";
import { jobPath, namespacePath, paginated, pub } from "./base";

const list = pub
  .route({
    method: "GET",
    path: "/v1/namespace/{namespaceId}/ingest-jobs",
    operationId: "listIngestJobs",
    summary: "Retrieve a list of ingest jobs",
    description:
      "Retrieve a paginated list of ingest jobs for the authenticated organization.",
    tags: ["Ingest Jobs"],
    successStatus: 200,
    successDescription: "The retrieved ingest jobs",
  })
  .meta({
    legacy: {
      envelope: "paginated",
      routeName: "GET /v1/namespace/[namespaceId]/ingest-jobs",
      params: [namespaceIdPathSchema, tenantHeaderSchema],
      query: getIngestionJobsSchema,
      extensions: {
        "x-speakeasy-name-override": "list",
        "x-speakeasy-group": "ingestJobs",
        "x-speakeasy-pagination": {
          type: "cursor",
          inputs: [
            {
              name: "cursor",
              in: "parameters",
              type: "cursor",
            },
          ],
          outputs: {
            nextCursor: "$.pagination.nextCursor",
          },
        },
        ...makeCodeSamples(ts`
const jobs = await ns.ingestion.all();
console.log(jobs);
`),
      },
    },
  })
  .input(getIngestionJobsSchema.extend(namespacePath))
  .output(paginated(IngestJobSchema));

/** The free-plan pages quota (429) runs before the body is parsed. */
const create = pub
  .route({
    method: "POST",
    path: "/v1/namespace/{namespaceId}/ingest-jobs",
    operationId: "createIngestJob",
    summary: "Create an ingest job",
    description:
      "Create an ingest job for the authenticated organization. You can control how documents are parsed and chunked using the optional `config` object (for example, chunk size, overlap, language, and advanced OCR/LLM options).",
    tags: ["Ingest Jobs"],
    successStatus: 201,
    successDescription: "The created ingest job",
  })
  .meta({
    legacy: {
      envelope: "data",
      routeName: "POST /v1/namespace/[namespaceId]/ingest-jobs",
      preValidation: ["freePagesQuota"],
      params: [namespaceIdPathSchema, tenantHeaderSchema],
      body: createIngestJobSchema,
      extensions: {
        "x-speakeasy-name-override": "create",
        "x-speakeasy-group": "ingestJobs",
        ...makeCodeSamples(ts`
const job = await ns.ingestion.create({
  payload: {
    type: "TEXT",
    text: "This is some content to ingest into the knowledge base.",
  },
  config: {
    metadata: {
      foo: "bar",
    },
    chunkSize: 2048,
  },
});
console.log(job);
`),
      },
    },
  })
  .input(createIngestJobSchema.extend(namespacePath))
  .output(IngestJobSchema);

const get = pub
  .route({
    method: "GET",
    path: "/v1/namespace/{namespaceId}/ingest-jobs/{jobId}",
    operationId: "getIngestJobInfo",
    summary: "Retrieve an ingest job",
    description: "Retrieve the info for an ingest job.",
    tags: ["Ingest Jobs"],
    successStatus: 200,
    successDescription: "The retrieved ingest job",
  })
  .meta({
    legacy: {
      envelope: "data",
      routeName: "GET /v1/namespace/[namespaceId]/ingest-jobs/[jobId]",
      params: [namespaceIdPathSchema, jobIdPathSchema, tenantHeaderSchema],
      extensions: {
        "x-speakeasy-name-override": "get",
        "x-speakeasy-group": "ingestJobs",
        ...makeCodeSamples(ts`
const job = await ns.ingestion.get("job_123");
console.log(job);
`),
      },
    },
  })
  .input(z.object(jobPath))
  .output(IngestJobSchema);

/** Body ignored. */
const del = pub
  .route({
    method: "DELETE",
    path: "/v1/namespace/{namespaceId}/ingest-jobs/{jobId}",
    operationId: "deleteIngestJob",
    summary: "Delete an ingest job",
    description: "Delete an ingest job for the authenticated organization.",
    tags: ["Ingest Jobs"],
    successStatus: 200,
    successDescription: "The deleted ingest job",
  })
  .meta({
    legacy: {
      envelope: "data",
      routeName: "DELETE /v1/namespace/[namespaceId]/ingest-jobs/[jobId]",
      specSuccessStatus: 204,
      params: [namespaceIdPathSchema, jobIdPathSchema, tenantHeaderSchema],
      extensions: {
        "x-speakeasy-name-override": "delete",
        "x-speakeasy-group": "ingestJobs",
        "x-speakeasy-max-method-params": 1,
        ...makeCodeSamples(ts`
await ns.ingestion.delete("job_123");
console.log("Ingest job queued for deletion");
`),
      },
    },
  })
  .input(z.object(jobPath))
  .output(IngestJobSchema);

/** Body ignored (TS SDK 1.9.1 sends one). */
const reIngest = pub
  .route({
    method: "POST",
    path: "/v1/namespace/{namespaceId}/ingest-jobs/{jobId}/re-ingest",
    operationId: "reIngestJob",
    summary: "Re-ingest a job",
    description: "Re-ingest a job for the authenticated organization.",
    tags: ["Ingest Jobs"],
    successStatus: 200,
    successDescription: "The re-ingested job",
  })
  .meta({
    legacy: {
      envelope: "data",
      routeName:
        "POST /v1/namespace/[namespaceId]/ingest-jobs/[jobId]/re-ingest",
      params: [namespaceIdPathSchema, jobIdPathSchema, tenantHeaderSchema],
      extensions: {
        "x-speakeasy-name-override": "reIngest",
        "x-speakeasy-group": "ingestJobs",
        "x-speakeasy-max-method-params": 1,
        ...makeCodeSamples(ts`
const result = await ns.ingestion.reIngest("job_123");
console.log("Job queued for re-ingestion: ", result);
`),
      },
    },
  })
  .input(z.object(jobPath))
  .output(IngestJobSchema.pick({ id: true }));

export const ingestJobs = {
  list,
  create,
  get,
  delete: del,
  reIngest,
};
