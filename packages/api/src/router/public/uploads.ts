import { AgentsetApiError } from "../../errors";
import { pub } from "../../orpc/base";
import { scopedNamespace } from "../../orpc/middleware/namespace";
import { createBatchUpload, createUpload } from "../../services/uploads";

/** A failed presign: too large for the plan → 429 (C13), else 500. */
const uploadError = (result: { code: string; error: string }) =>
  new AgentsetApiError({
    code:
      result.code === "file_too_large"
        ? "rate_limit_exceeded"
        : "internal_server_error",
    message: result.error,
  });

/** P19: a presigned PUT into the namespace's folder. */
const create = pub.uploads.create.handler(async ({ input, context }) => {
  const result = await createUpload({
    namespaceId: scopedNamespace(context).id,
    plan: context.organization.plan,
    file: {
      fileName: input.fileName,
      contentType: input.contentType,
      fileSize: input.fileSize,
    },
  });
  if (!result.success) throw uploadError(result);
  return result.data;
});

/** P20: one presigned PUT per file; any file over the plan's size fails all. */
const createBatch = pub.uploads.createBatch.handler(
  async ({ input, context }) => {
    const result = await createBatchUpload({
      namespaceId: scopedNamespace(context).id,
      plan: context.organization.plan,
      files: input.files,
    });
    if (!result.success) throw uploadError(result);
    return result.data;
  },
);

export const uploads = { create, createBatch };
