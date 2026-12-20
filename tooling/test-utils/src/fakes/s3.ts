import { S3Client } from "@aws-sdk/client-s3";
import { vi } from "vitest";

import { globalSlot } from "./state";

export interface S3Write {
  op: "put" | "delete" | "copy";
  bucket: string;
  key: string;
  contentType?: string;
  size?: number;
}

interface StoredObject {
  body: Uint8Array;
  contentType?: string;
  lastModified: Date;
}

const toBytes = async (body: unknown): Promise<Uint8Array> => {
  if (body === undefined || body === null) return new Uint8Array();
  if (typeof body === "string") return new TextEncoder().encode(body);
  if (body instanceof Uint8Array) return body;
  if (body instanceof Blob) return new Uint8Array(await body.arrayBuffer());
  return new TextEncoder().encode(JSON.stringify(body));
};

/**
 * In-memory S3: every `S3Client#send` is served from a map; writes and
 * deletes are recorded. Presigning stays real (it is local signing only).
 */
export const s3Fake = globalSlot("s3", () => ({
  objects: new Map<string, StoredObject>(),
  writes: [] as S3Write[],
  reads: 0,
  /** Makes a command fail: return the error for `${command} ${bucket}/${key}`. */
  fail: undefined as ((request: string) => Error | undefined) | undefined,
  reset() {
    this.objects.clear();
    this.writes = [];
    this.reads = 0;
    this.fail = undefined;
  },
  put(
    bucket: string,
    key: string,
    body: string | Uint8Array = "",
    contentType?: string,
  ) {
    this.objects.set(`${bucket}/${key}`, {
      body: typeof body === "string" ? new TextEncoder().encode(body) : body,
      contentType,
      lastModified: new Date("2025-01-01T00:00:00.000Z"),
    });
  },
  has(bucket: string, key: string) {
    return this.objects.has(`${bucket}/${key}`);
  },
}));

const notFound = () =>
  Object.assign(new Error("NotFound"), {
    name: "NotFound",
    $metadata: { httpStatusCode: 404 },
  });

const handle = async (command: {
  constructor: { name: string };
  input: Record<string, any>;
}) => {
  const input = command.input;
  const id = `${input.Bucket}/${input.Key}`;
  const failure = s3Fake.fail?.(`${command.constructor.name} ${id}`);
  if (failure) throw failure;
  switch (command.constructor.name) {
    case "HeadObjectCommand": {
      s3Fake.reads++;
      const object = s3Fake.objects.get(id);
      if (!object) throw notFound();
      return {
        ContentLength: object.body.byteLength,
        ContentType: object.contentType,
        LastModified: object.lastModified,
        Metadata: {},
      };
    }
    case "GetObjectCommand": {
      s3Fake.reads++;
      const object = s3Fake.objects.get(id);
      if (!object) throw Object.assign(notFound(), { name: "NoSuchKey" });
      return {
        ContentLength: object.body.byteLength,
        ContentType: object.contentType,
        Body: {
          transformToString: async () => new TextDecoder().decode(object.body),
          transformToByteArray: async () => object.body,
        },
      };
    }
    case "PutObjectCommand": {
      const body = await toBytes(input.Body);
      s3Fake.objects.set(id, {
        body,
        contentType: input.ContentType,
        lastModified: new Date("2025-01-01T00:00:00.000Z"),
      });
      s3Fake.writes.push({
        op: "put",
        bucket: input.Bucket,
        key: input.Key,
        contentType: input.ContentType,
        size: body.byteLength,
      });
      return {};
    }
    case "DeleteObjectCommand": {
      s3Fake.objects.delete(id);
      s3Fake.writes.push({
        op: "delete",
        bucket: input.Bucket,
        key: input.Key,
      });
      return {};
    }
    case "DeleteObjectsCommand": {
      for (const { Key } of input.Delete?.Objects ?? []) {
        s3Fake.objects.delete(`${input.Bucket}/${Key}`);
        s3Fake.writes.push({ op: "delete", bucket: input.Bucket, key: Key });
      }
      return { Deleted: input.Delete?.Objects ?? [] };
    }
    case "CopyObjectCommand": {
      const source = s3Fake.objects.get(String(input.CopySource));
      if (!source) throw notFound();
      s3Fake.objects.set(id, source);
      s3Fake.writes.push({ op: "copy", bucket: input.Bucket, key: input.Key });
      return {};
    }
    case "ListObjectsV2Command": {
      s3Fake.reads++;
      const prefix = `${input.Bucket}/${input.Prefix ?? ""}`;
      const keys = [...s3Fake.objects.keys()]
        .filter((key) => key.startsWith(prefix))
        .sort()
        .map((key) => key.slice(String(input.Bucket).length + 1));
      return {
        Contents: keys.map((Key) => ({ Key })),
        IsTruncated: false,
        KeyCount: keys.length,
      };
    }
    default:
      throw new Error(
        `S3 fake: unsupported command ${command.constructor.name}`,
      );
  }
};

/** Routes every S3Client#send in this worker to the in-memory store. */
export const installS3Fake = () => {
  // eslint-disable-next-line @typescript-eslint/unbound-method -- only inspected
  if (vi.isMockFunction(S3Client.prototype.send)) return;
  vi.spyOn(S3Client.prototype, "send").mockImplementation(((command: never) =>
    handle(command)) as never);
};
