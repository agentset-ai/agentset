import { AgentsetApiError } from "@/lib/api/errors";
import { withNamespaceApiHandler } from "@/lib/api/handler/namespace";
import { makeApiSuccessResponse } from "@/lib/api/response";
import { parseRequestBody } from "@/lib/api/utils";
import { createUpload } from "@/services/uploads";

import {
  uploadFileSchema,
  UploadResultSchema,
} from "@agentset/api-contract/schemas/upload";

export const POST = withNamespaceApiHandler(
  async ({ namespace, organization, headers, req }) => {
    const { fileName, contentType, fileSize } =
      await uploadFileSchema.parseAsync(await parseRequestBody(req));

    const result = await createUpload({
      namespaceId: namespace.id,
      plan: organization.plan,
      file: { fileName, contentType, fileSize },
    });

    if (!result.success) {
      throw new AgentsetApiError({
        code:
          result.code === "file_too_large"
            ? "rate_limit_exceeded"
            : "internal_server_error",
        message: result.error,
      });
    }

    return makeApiSuccessResponse({
      data: UploadResultSchema.parse(result.data),
      headers,
      status: 201,
    });
  },
  { logging: { routeName: "POST /v1/namespace/[namespaceId]/uploads" } },
);
