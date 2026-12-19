import { extname } from "node:path";
import { getMaxUploadSize, uploadSizeLimitError } from "@/lib/upload-limits";
import { z } from "zod/v4";

import {
  batchUploadSchema,
  uploadFileSchema,
} from "@agentset/api-contract/schemas/upload";
import { presignUploadUrl } from "@agentset/storage";
import { filenamize, tryCatch } from "@agentset/utils";

const generateStorageKey = (namespaceId: string, fileName: string): string => {
  const ext = extname(fileName);
  const filename = filenamize(fileName.replace(ext, ""));
  return `namespaces/${namespaceId}/${filename}${ext}`;
};

export const validateNamespaceFileKey = (namespaceId: string, key: string) => {
  // make sure the file key used for MANAGED_FILE is valid and matches the format of `namespaces/${namespaceId}/${filename}${ext}`
  // this also ensures that the file belongs to the namespace
  return key.startsWith(`namespaces/${namespaceId}/`);
};

export const createUpload = async ({
  namespaceId,
  file,
  plan,
}: {
  file: z.infer<typeof uploadFileSchema>;
  namespaceId: string;
  plan: string;
}) => {
  if (file.fileSize > getMaxUploadSize(plan)) {
    return {
      success: false as const,
      code: "file_too_large" as const,
      error: uploadSizeLimitError(plan, [file.fileName]),
    };
  }

  const key = generateStorageKey(namespaceId, file.fileName);
  const urlResult = await tryCatch(
    presignUploadUrl({
      key,
      contentType: file.contentType,
      fileSize: file.fileSize,
    }),
  );

  if (urlResult.error) {
    return {
      success: false as const,
      code: "presign_failed" as const,
      error: "Failed to generate presigned URL",
    };
  }

  return {
    success: true as const,
    data: {
      url: urlResult.data,
      key,
    },
  };
};

export const createBatchUpload = async ({
  namespaceId,
  files,
  plan,
}: z.infer<typeof batchUploadSchema> & {
  namespaceId: string;
  plan: string;
}) => {
  const maxUploadSize = getMaxUploadSize(plan);
  const oversizedFiles = files.filter((file) => file.fileSize > maxUploadSize);
  if (oversizedFiles.length > 0) {
    return {
      success: false as const,
      code: "file_too_large" as const,
      error: uploadSizeLimitError(
        plan,
        oversizedFiles.map((file) => file.fileName),
      ),
    };
  }

  const preparedFiles = files.map((file) => ({
    ...file,
    key: generateStorageKey(namespaceId, file.fileName),
  }));
  const urlResults = await Promise.all(
    preparedFiles.map(async (file) => {
      const urlResult = await tryCatch(
        presignUploadUrl({
          key: file.key,
          contentType: file.contentType,
          fileSize: file.fileSize,
        }),
      );

      return {
        url: urlResult,
        key: file.key,
      };
    }),
  );

  const failedResults = urlResults.filter((result) => result.url.error);
  if (failedResults.length > 0) {
    return {
      success: false as const,
      code: "presign_failed" as const,
      error: "Failed to generate presigned URLs",
    };
  }

  return {
    success: true as const,
    data: urlResults.map((result) => ({
      url: result.url.data!,
      key: result.key,
    })),
  };
};
