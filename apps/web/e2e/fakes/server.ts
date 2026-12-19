/**
 * Fakes for every external service the app server calls under e2e: email
 * (Resend), Trigger.dev, S3/R2, Stripe, Vercel domains API, Tinybird, the
 * model providers (Azure OpenAI embeddings + Responses stream, Cohere,
 * ZeroEntropy) and the vector stores (Turbopuffer, Pinecone).
 *
 * The app reaches it through fakes/preload.ts (TLS to any non-local host
 * lands here); requests are told apart by their `Host` header. Tests read and
 * seed state through `/__fakes/*` on the fakes origin (fakes/client.ts).
 *
 *   bun e2e/fakes/server.ts      # port from E2E_FAKES_PORT (default E2E_PORT + 1000)
 */
import { createServer } from "node:http";
import type { IncomingMessage } from "node:http";

import type { FakeCall } from "./state";
import { fakesPort } from "../support/env";
import { handleProvider } from "./providers";
import { handleService } from "./services";
import { createState, send } from "./state";

const state = createState();

const readBody = (req: IncomingMessage) =>
  new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });

const server = createServer((req, res) => {
  void (async () => {
    const body = await readBody(req);
    // browser uploads are proxied here by the Playwright fixture with the
    // original host in x-e2e-host; the app server's calls keep their Host
    const forwarded = req.headers["x-e2e-host"];
    const host = (
      (typeof forwarded === "string" ? forwarded : req.headers.host) ?? ""
    ).toLowerCase();
    const url = new URL(req.url ?? "/", `http://${host || "fakes"}`);
    const call: FakeCall = {
      host,
      method: req.method ?? "GET",
      url,
      headers: req.headers,
      body,
      json: <T>() => (body.length ? JSON.parse(body.toString()) : {}) as T,
    };

    const handled =
      (await handleService(state, call, res)) ||
      (await handleProvider(state, call, res));
    if (handled) return;

    state.unexpected.push(`${call.method} ${host}${url.pathname}`);
    send(res, 599, { error: `e2e fakes: no fake for ${host}${url.pathname}` });
  })().catch((error: unknown) => {
    console.error("[fakes]", error);
    if (!res.headersSent) send(res, 500, { error: String(error) });
    else res.end();
  });
});

server.listen(fakesPort, "127.0.0.1", () => {
  console.log(`[fakes] listening on http://127.0.0.1:${fakesPort}`);
});

const shutdown = () => server.close(() => process.exit(0));
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
