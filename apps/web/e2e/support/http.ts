/**
 * Raw HTTP to the app server with an explicit `Host` header (no DNS, no
 * redirect following, no browser), for the host matrix and the HTTP API
 * smoke. Bodies are returned as text; headers lowercased.
 */
import http from "node:http";

import { port } from "./env";

export interface RawResponse {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: string;
  json: <T = Record<string, unknown>>() => T;
}

export interface RawRequest {
  method?: string;
  headers?: Record<string, string>;
  body?: string | Buffer;
}

export const hostRequest = (
  host: string,
  path: string,
  { method = "GET", headers = {}, body }: RawRequest = {},
) =>
  new Promise<RawResponse>((resolve, reject) => {
    const req = http.request(
      {
        host: "127.0.0.1",
        port,
        path,
        method,
        headers: {
          host,
          ...(body !== undefined && {
            "content-length": Buffer.byteLength(body),
          }),
          ...headers,
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: text,
            json: <T>() => JSON.parse(text) as T,
          });
        });
        res.on("error", reject);
      },
    );
    req.on("error", reject);
    req.setTimeout(60_000, () =>
      req.destroy(new Error(`timeout ${host}${path}`)),
    );
    if (body !== undefined) req.write(body);
    req.end();
  });

export const HTML = { accept: "text/html,application/xhtml+xml" };
export const JSON_ACCEPT = { accept: "application/json" };

export const bearer = (key: string) => ({ authorization: `Bearer ${key}` });
