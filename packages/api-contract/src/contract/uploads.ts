import { z } from "zod/v4";

import { makeCodeSamples, ts } from "../openapi/v1/code-samples";
import { namespaceIdPathSchema } from "../openapi/v1/utils";
import {
  batchUploadSchema,
  uploadFileSchema,
  UploadResultSchema,
} from "../schemas/upload";
import { namespacePath, pub } from "./base";

const create = pub
  .route({
    method: "POST",
    path: "/v1/namespace/{namespaceId}/uploads",
    operationId: "createUpload",
    summary: "Create presigned URL for file upload",
    description:
      "Generate a presigned URL for uploading a single file to the specified namespace. Files are limited to 5 MB on the Free plan and 200 MB on paid plans.",
    tags: ["Uploads"],
    successStatus: 201,
    successDescription: "Presigned URL generated successfully",
  })
  .meta({
    legacy: {
      envelope: "data",
      routeName: "POST /v1/namespace/[namespaceId]/uploads",
      params: [namespaceIdPathSchema],
      body: uploadFileSchema,
      extensions: {
        "x-speakeasy-name-override": "create",
        ...makeCodeSamples(ts`
const result = await ns.uploads.upload({
  file: fs.createReadStream("./example.md"),
  contentType: "text/markdown",
});
console.log("Uploaded successfully: ", result.key);

// OR get the pre-signed URL manually
const file = fs.readFileSync("./example.md");
const result = await ns.uploads.create({
  fileName: "example.md",
  fileSize: file.length,
  contentType: "text/markdown",
});

await fetch(result.url, {
  method: "PUT",
  body: file,
  headers: {
    "Content-Type": "text/markdown",
  },
});
console.log("Uploaded successfully: ", result.key);
`),
      },
    },
  })
  .input(uploadFileSchema.extend(namespacePath))
  .output(UploadResultSchema);

const createBatch = pub
  .route({
    method: "POST",
    path: "/v1/namespace/{namespaceId}/uploads/batch",
    operationId: "createBatchUpload",
    summary: "Create presigned URLs for batch file upload",
    description:
      "Generate presigned URLs for uploading multiple files to the specified namespace. Files are limited to 5 MB on the Free plan and 200 MB on paid plans.",
    tags: ["Uploads"],
    successStatus: 201,
    successDescription: "Presigned URLs generated successfully",
  })
  .meta({
    legacy: {
      envelope: "data",
      routeName: "POST /v1/namespace/[namespaceId]/uploads/batch",
      params: [namespaceIdPathSchema],
      body: batchUploadSchema,
      extensions: {
        "x-speakeasy-name-override": "createBatch",
        ...makeCodeSamples(ts`
const results = await ns.uploads.uploadBatch([
  {
    file: fs.createReadStream("./example-1.md"),
    contentType: "text/markdown",
  },
  {
    file: fs.createReadStream("./example-2.md"),
    contentType: "text/markdown",
  },
]);
console.log("Uploaded successfully: ", results.map((result) => result.key));

// OR get the pre-signed URLs manually
const file1 = fs.readFileSync("./example-1.md");
const file2 = fs.readFileSync("./example-2.md");

const results = await ns.uploads.createBatch({
  files: [
    {
      fileName: "example-1.md",
      fileSize: file1.length,
      contentType: "text/markdown",
    },
    {
      fileName: "example-2.md",
      fileSize: file2.length,
      contentType: "text/markdown",
    },
  ],
});

await Promise.all([file1, file2].map(async (file, i) => {
  await fetch(results[i]!.url, {
    method: "PUT",
    body: file,
    headers: {
      "Content-Type": "text/markdown",
    },
  });
}));

console.log("Upload URLs:", results.map((result) => result.key));
`),
      },
    },
  })
  .input(batchUploadSchema.extend(namespacePath))
  .output(z.array(UploadResultSchema));

export const uploads = { create, createBatch };
