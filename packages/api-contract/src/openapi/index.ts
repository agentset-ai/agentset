import type { oas31 } from "zod-openapi";
import { createDocument } from "zod-openapi";

import { webhookEventSchema } from "@agentset/webhooks";

import { contract } from "../contract";
import { buildPaths, specOperations } from "./emitter";
import { keepZod43Spelling, stripSpellingMarkers } from "./zod-spelling";

/** Order of `paths` in the published spec, as the legacy generator wrote it. */
export const specPathOrder = [
  "/v1/namespace",
  "/v1/namespace/{namespaceId}",
  "/v1/namespace/{namespaceId}/ingest-jobs",
  "/v1/namespace/{namespaceId}/ingest-jobs/{jobId}",
  "/v1/namespace/{namespaceId}/ingest-jobs/{jobId}/re-ingest",
  "/v1/namespace/{namespaceId}/documents",
  "/v1/namespace/{namespaceId}/documents/{documentId}",
  "/v1/namespace/{namespaceId}/documents/{documentId}/chunks-download-url",
  "/v1/namespace/{namespaceId}/documents/{documentId}/file-download-url",
  "/v1/namespace/{namespaceId}/search",
  "/v1/namespace/{namespaceId}/uploads",
  "/v1/namespace/{namespaceId}/uploads/batch",
  "/v1/namespace/{namespaceId}/hosting",
  "/v1/namespace/{namespaceId}/warm-up",
];

/** The public spec of this deployment region (schemas read it at import). */
export const createOpenApiDocument = (): oas31.OpenAPIObject => {
  const document = createDocument(
    {
      openapi: "3.1.1",
      info: {
        title: "AgentsetAPI",
        description: "Agentset is agentic rag-as-a-service",
        version: "0.0.1",
        contact: {
          name: "Agentset Support",
          email: "support@agentset.ai",
          url: "https://api.agentset.ai/",
        },
        license: {
          name: "MIT License",
          url: "https://github.com/agentset-ai/agentset/blob/main/LICENSE.md",
        },
      },
      servers: [
        {
          url: "https://api.agentset.ai",
          description: "Production API",
        },
      ],
      "x-speakeasy-globals": {
        parameters: [
          {
            $ref: "#/components/parameters/NamespaceIdRef",
          },
          {
            $ref: "#/components/parameters/TenantIdRef",
          },
        ],
      },
      paths: buildPaths(specOperations(contract), specPathOrder),
      components: {
        schemas: {
          webhookEventSchema,
        },
        securitySchemes: {
          token: {
            type: "http",
            description: "Default authentication mechanism",
            scheme: "bearer",
            "x-speakeasy-example": "AGENTSET_API_KEY",
          },
        },
      },
    },
    { override: keepZod43Spelling },
  );
  return stripSpellingMarkers(document);
};
