import { createHash } from "node:crypto";
import { crc32 } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import type * as Storage from "@agentset/storage";
import { startS3Recorder } from "@agentset/test-utils/fakes";

const BUCKET = "agentset-recorder";

let recorder: Awaited<ReturnType<typeof startS3Recorder>>;
let storage: typeof Storage;

beforeAll(async () => {
  recorder = await startS3Recorder();
  vi.resetModules();
  vi.stubEnv("S3_ENDPOINT", recorder.endpoint);
  vi.stubEnv("S3_ACCESS_KEY", "recorder-access-key");
  vi.stubEnv("S3_SECRET_KEY", "recorder-secret-key");
  vi.stubEnv("S3_BUCKET", BUCKET);
  vi.stubEnv("ASSETS_S3_BUCKET", "agentset-recorder-assets");
  vi.stubEnv("ASSETS_S3_URL", "https://assets.recorder.invalid");
  vi.stubEnv("IMAGES_S3_BUCKET", "agentset-recorder-images");
  storage = await import("@agentset/storage");
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await recorder.close();
});

const crc32Base64 = (body: string) => {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(crc32(body));
  return bytes.toString("base64");
};

const sha256Hex = (body: string) =>
  createHash("sha256").update(body).digest("hex");

const lastRequest = () => recorder.requests.at(-1)!;

/** A checksum the store may verify must describe the bytes it receives. */
const expectChecksumsToMatch = (body: string) => {
  const { headers } = lastRequest();
  expect(headers["content-encoding"]).toBeUndefined();
  expect(headers["x-amz-content-sha256"]).toBe(sha256Hex(body));
  if (headers["x-amz-checksum-crc32"] !== undefined) {
    expect(headers["x-amz-checksum-crc32"]).toBe(crc32Base64(body));
  }
};

describe("storage against an S3-compatible endpoint", () => {
  const key = "namespaces/ns_rec/documents/doc_rec/chunks.json";
  const chunks = JSON.stringify({ chunks: [{ text: "Release notes" }] });

  it("presigns an upload URL a browser can PUT a file to", async () => {
    const file = "Release notes for the recorder";
    const url = new URL(
      await storage.presignUploadUrl({
        key: "namespaces/ns_rec/notes.txt",
        contentType: "text/plain",
        fileSize: file.length,
      }),
    );

    expect(url.origin).toBe(recorder.endpoint);
    expect(url.pathname).toBe(`/${BUCKET}/namespaces/ns_rec/notes.txt`);
    expect(url.searchParams.get("X-Amz-Expires")).toBe("3600");
    expect(url.searchParams.get("X-Amz-SignedHeaders")).toBe(
      "content-length;content-type;host",
    );

    const response = await fetch(url, {
      method: "PUT",
      body: file,
      headers: { "content-type": "text/plain" },
    });

    expect(response.status).toBe(200);
    expect(
      recorder.objects.get(`${BUCKET}/namespaces/ns_rec/notes.txt`),
    ).toEqual({ body: Buffer.from(file), contentType: "text/plain" });
  });

  it("uploads an object with checksums of its body", async () => {
    await storage.uploadObject(key, chunks, {
      contentType: "application/json",
    });

    const put = lastRequest();
    expect(put.method).toBe("PUT");
    expect(put.path).toBe(`/${BUCKET}/${key}`);
    expect(put.headers["content-type"]).toBe("application/json");
    expect(put.body.toString()).toBe(chunks);
    expectChecksumsToMatch(chunks);
  });

  it("reads the object back and presigns its download", async () => {
    expect(await storage.checkFileExists(key)).toBe(true);
    const object = await storage.getObject(key);
    expect(await object.Body?.transformToString()).toBe(chunks);

    const { url } = await storage.presignGetUrl(key, {
      fileName: "chunks.json",
    });
    const download = new URL(url);
    expect(download.searchParams.get("response-content-disposition")).toBe(
      'attachment; filename="chunks.json"',
    );
    expect(await (await fetch(download)).text()).toBe(chunks);
  });

  it("deletes objects with a checksummed request", async () => {
    await storage.deleteManyObjects([key]);

    const request = lastRequest();
    expect(request.method).toBe("POST");
    expect(request.query.has("delete")).toBe(true);
    // DeleteObjects needs an integrity header on every S3-compatible store
    expect(request.headers["x-amz-checksum-crc32"]).toBe(
      crc32Base64(request.body.toString()),
    );
    expectChecksumsToMatch(request.body.toString());
    expect(await storage.checkFileExists(key)).toBe(false);
  });
});
