import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

export interface RecordedS3Request {
  method: string;
  /** path-style: `/<bucket>/<key>` */
  path: string;
  query: URLSearchParams;
  headers: Record<string, string | string[] | undefined>;
  body: Buffer;
}

interface StoredObject {
  body: Buffer;
  contentType?: string;
}

const xml = (body: string) =>
  `<?xml version="1.0" encoding="UTF-8"?>${body.replace(
    /^<(\w+)>/,
    '<$1 xmlns="http://s3.amazonaws.com/doc/2006-03-01/">',
  )}`;

/**
 * S3-compatible HTTP endpoint on 127.0.0.1 (path-style) that records every
 * request and keeps objects in memory. Unlike `installS3Fake`, calls go
 * through the real AWS SDK stack (signing, checksums, serialization), so a
 * test sees the bytes a store would receive, and presigned URLs can be
 * fetched. Point `S3_ENDPOINT` at `endpoint`.
 */
export const startS3Recorder = async () => {
  const requests: RecordedS3Request[] = [];
  const objects = new Map<string, StoredObject>();

  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const url = new URL(req.url ?? "/", "http://s3.recorder");
      const body = Buffer.concat(chunks);
      const method = req.method ?? "GET";
      requests.push({
        method,
        path: url.pathname,
        query: url.searchParams,
        headers: req.headers,
        body,
      });

      const [bucket = "", ...rest] = url.pathname.slice(1).split("/");
      const key = rest.map(decodeURIComponent).join("/");
      const id = `${bucket}/${key}`;

      if (method === "PUT") {
        objects.set(id, { body, contentType: req.headers["content-type"] });
        res.writeHead(200, { etag: '"recorded"' }).end();
        return;
      }
      if (method === "POST" && url.searchParams.has("delete")) {
        const keys = [...body.toString().matchAll(/<Key>([^<]*)<\/Key>/g)];
        for (const [, deleted] of keys) objects.delete(`${bucket}/${deleted}`);
        res
          .writeHead(200, { "content-type": "application/xml" })
          .end(
            xml(
              `<DeleteResult>${keys
                .map(
                  ([, deleted]) => `<Deleted><Key>${deleted}</Key></Deleted>`,
                )
                .join("")}</DeleteResult>`,
            ),
          );
        return;
      }
      if (method === "DELETE") {
        objects.delete(id);
        res.writeHead(204).end();
        return;
      }
      const object = objects.get(id);
      if (!object) {
        res
          .writeHead(404, { "content-type": "application/xml" })
          .end(
            method === "HEAD"
              ? undefined
              : xml("<Error><Code>NoSuchKey</Code></Error>"),
          );
        return;
      }
      res
        .writeHead(200, {
          "content-type": object.contentType ?? "application/octet-stream",
          "content-length": String(object.body.byteLength),
          etag: '"recorded"',
        })
        .end(method === "HEAD" ? undefined : object.body);
    });
  });

  await new Promise<void>((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve()),
  );
  const { port } = server.address() as AddressInfo;

  return {
    endpoint: `http://127.0.0.1:${port}`,
    requests,
    objects,
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      ),
  };
};
