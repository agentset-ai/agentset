import { z } from "zod/v4";

import { env } from "@agentset/engine/env";

type PartitionApiPath = "/ingest" | "/crawl" | "/youtube";

const MAX_REASON_LENGTH = 200;

const startedCallSchema = z.object({ call_id: z.string().min(1) });

/**
 * A partition API call that failed: unreachable, refused, or answered
 * without a call id. The message names the endpoint's path and the
 * response's status, never the host or the request.
 */
export class PartitionApiError extends Error {
  // kept by the EU run error, which drops the message; none when no
  // response came
  readonly status: number | undefined;

  constructor(path: PartitionApiPath, reason: string, status?: number) {
    super(
      status === undefined
        ? `Partition API ${path} failed: ${reason}`
        : `Partition API ${path} returned HTTP ${status}: ${reason}`,
    );
    this.name = "PartitionApiError";
    this.status = status;
  }
}

const parseBody = (text: string): { json: unknown } | { reason: string } => {
  if (text.trim() === "") return { reason: "empty body" };

  try {
    return { json: JSON.parse(text) };
  } catch {
    // gateways answer with HTML error pages
    return { reason: "non-JSON body" };
  }
};

// string fields only: validation errors put a list in `detail` that echoes
// the request's values
const getErrorReason = (body: unknown) => {
  if (typeof body !== "object" || body === null) return "no error message";

  const { detail, error, message } = body as Record<string, unknown>;
  const reason = [detail, error, message]
    .find((value): value is string => typeof value === "string")
    ?.replace(/\s+/g, " ")
    .trim();
  if (!reason) return "no error message";

  return reason.length > MAX_REASON_LENGTH
    ? `${reason.slice(0, MAX_REASON_LENGTH)}...`
    : reason;
};

// the error's code (ECONNREFUSED, UND_ERR_SOCKET, ...) says why without
// naming the host, unlike its message and cause
const withErrorCode = (reason: string, error: unknown) => {
  let current = error;
  for (let depth = 0; depth < 3 && current instanceof Error; depth++) {
    const { code } = current as { code?: unknown };
    if (typeof code === "string" && /^[A-Z][A-Z0-9_]*$/.test(code)) {
      return `${reason} (${code})`;
    }
    current = current.cause;
  }
  return reason;
};

/**
 * Starts a partition API call, which completes the wait token in `body` when
 * it's done. Returns the call's id.
 *
 * Not retried: a 502/504 or a dropped connection can follow a call the API
 * already started, and the request has no idempotency key, so a repeat
 * could partition the document twice and leave its batches behind.
 */
export const startPartitionCall = async (
  path: PartitionApiPath,
  body: string,
) => {
  const response = await fetch(`${env.PARTITION_API_URL}${path}`, {
    method: "POST",
    headers: {
      "api-key": env.PARTITION_API_KEY,
      "Content-Type": "application/json",
    },
    body,
  }).catch((error: unknown) => {
    throw new PartitionApiError(path, withErrorCode("network error", error));
  });
  const text = await response.text().catch((error: unknown) => {
    throw new PartitionApiError(
      path,
      withErrorCode("body not read", error),
      response.status,
    );
  });
  const parsed = parseBody(text);

  if (response.status !== 200) {
    throw new PartitionApiError(
      path,
      "reason" in parsed ? parsed.reason : getErrorReason(parsed.json),
      response.status,
    );
  }

  if ("reason" in parsed) {
    throw new PartitionApiError(path, parsed.reason, response.status);
  }

  const started = startedCallSchema.safeParse(parsed.json);
  if (!started.success) {
    throw new PartitionApiError(path, "no call id", response.status);
  }

  return started.data.call_id;
};
