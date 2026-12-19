import { AgentsetApiError } from "@/lib/api/errors";
import { withApiHandler } from "@/lib/api/handler";
import { makeApiSuccessResponse } from "@/lib/api/response";
import { parseRequestBody } from "@/lib/api/utils";
import { createNamespace } from "@/services/namespaces/create";
import {
  validateEmbeddingModel,
  validateVectorStoreConfig,
} from "@/services/namespaces/validate";

import {
  createNamespaceSchema,
  NamespaceSchema,
} from "@agentset/api-contract/schemas/namespace";
import { Prisma } from "@agentset/db";
import { db } from "@agentset/db/client";
import { prefixId } from "@agentset/utils";

export const GET = withApiHandler(
  async ({ organization, headers }) => {
    const namespaces = await db.namespace.findMany({
      where: {
        organizationId: organization.id,
      },
      orderBy: {
        createdAt: "asc",
      },
    });

    return makeApiSuccessResponse({
      data: namespaces.map((namespace) =>
        NamespaceSchema.parse({
          ...namespace,
          id: prefixId(namespace.id, "ns_"),
          organizationId: prefixId(namespace.organizationId, "org_"),
        }),
      ),
      headers,
    });
  },
  { logging: { routeName: "GET /v1/namespace" } },
);

export const POST = withApiHandler(
  async ({ organization, req, headers }) => {
    const parsed = await createNamespaceSchema.parseAsync(
      await parseRequestBody(req),
    );

    const { success: isValidVectorStore, error: vectorStoreError } =
      await validateVectorStoreConfig(
        parsed.vectorStoreConfig,
        parsed.embeddingConfig,
      );
    if (!isValidVectorStore) {
      throw new AgentsetApiError({
        code: "bad_request",
        message: vectorStoreError,
      });
    }

    const { success: isValidEmbedding, error: embeddingError } =
      await validateEmbeddingModel(parsed.embeddingConfig);
    if (!isValidEmbedding) {
      throw new AgentsetApiError({
        code: "bad_request",
        message: embeddingError,
      });
    }

    try {
      // TODO: check apiScope
      const namespace = await createNamespace({
        ...parsed,
        organizationId: organization.id,
      });

      return makeApiSuccessResponse({
        data: NamespaceSchema.parse({
          ...namespace,
          id: prefixId(namespace.id, "ns_"),
          organizationId: prefixId(namespace.organizationId, "org_"),
        }),
        headers,
        status: 201,
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        throw new AgentsetApiError({
          code: "conflict",
          message: `The slug "${parsed.slug}" is already in use.`,
        });
      }

      // let the default error handler handle the error
      throw error;
    }
  },
  { logging: { routeName: "POST /v1/namespace" } },
);
