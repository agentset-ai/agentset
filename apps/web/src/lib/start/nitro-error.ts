/**
 * Nitro's error handler (vite.config.ts): errors that reach Nitro outside
 * Start's own handling (Start answers its own errors, see errors.ts) are
 * logged through logRequestError (EU redaction), then answered by Nitro's
 * default handler.
 */
import { logRequestError } from "@agentset/api/log";

interface ErrorResponseInit {
  status?: number;
  statusText?: string;
  headers?: HeadersInit;
  body?: unknown;
}

type DefaultHandler = (error: unknown, event: unknown) => ErrorResponseInit;

export default function nitroErrorHandler(
  error: unknown,
  event: unknown,
  { defaultHandler }: { defaultHandler: DefaultHandler },
) {
  const res = defaultHandler(error, event);
  if ((res.status ?? 500) >= 500) {
    logRequestError("Unhandled server error", error);
  }
  return new Response(
    typeof res.body === "string" ? res.body : JSON.stringify(res.body, null, 2),
    res,
  );
}
