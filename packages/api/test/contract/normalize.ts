/**
 * Makes a recording deterministic without hiding behaviour:
 * - headers: content-type, retry-after, x-ratelimit-{limit,remaining,reset},
 *   allow and location are kept; reset and retry-after values (epoch ms)
 *   become a shared token (`<reset>`, a second distinct value `<reset:2>`);
 *   location and any other header (bar transport ones) only record presence,
 *   so an added or dropped header fails;
 * - ids: only the generated id part is replaced (`ns_<cuid:1>` keeps its
 *   prefix), consistently across response and side effects: cuid2 (new ids
 *   since L4-11, 24 chars, a letter first) and cuid v1 ("c" + 24, older rows);
 * - cursors: decoded (`cursor(<id>@<ms>)`), then normalized like the rest;
 * - timestamps produced while the case ran become `<now>` (seeded 2025
 *   timestamps and later ones, e.g. expiries, stay); presigned URL dates and
 *   signatures become tokens;
 * - PostHog `pathname`: the `/api` prefix of the app-host mount is dropped
 *   (`/api/v1/x` and `/v1/x` are the same endpoint).
 */
import type { Recording } from "./types";

export const KEPT_HEADERS = [
  "content-type",
  "retry-after",
  "x-ratelimit-limit",
  "x-ratelimit-remaining",
  "x-ratelimit-reset",
  "allow",
  "location",
] as const;

const RESET_HEADERS = new Set(["retry-after", "x-ratelimit-reset"]);

/** Set by the transport, not the handler. */
const TRANSPORT_HEADERS = new Set([
  "connection",
  "content-length",
  "date",
  "keep-alive",
  "transfer-encoding",
  "vary",
]);
const KEPT = new Set<string>(KEPT_HEADERS);

const CUID =
  /(?<![A-Za-z0-9])(?:c[a-z0-9]{20,31}|[a-z][a-z0-9]{23})(?![A-Za-z0-9])/g;
const ISO =
  /\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:?\d{2})?\b/g;

/** Anything from this long before the case started was produced by it. */
const RECENT_MS = 10 * 60_000;
/** Clock slack after the case ended. */
const SLACK_MS = 60_000;

export interface NormalizeContext {
  startedAt: number;
  endedAt: number;
}

const decodeCursor = (value: string) => {
  try {
    const decoded = Buffer.from(value, "base64").toString("utf8");
    const match = /^(.+):(\d+)$/.exec(decoded);
    if (!match) return null;
    return { id: match[1]!, ms: Number(match[2]) };
  } catch {
    return null;
  }
};

export const createNormalizer = ({ startedAt, endedAt }: NormalizeContext) => {
  const cuids = new Map<string, string>();
  // a later timestamp (an expiry) stays, so changes to it show up
  const isRecent = (ms: number) =>
    ms >= startedAt - RECENT_MS && ms <= endedAt + SLACK_MS;

  const string = (value: string): string =>
    value
      .replace(/X-Amz-Date=\d{8}T\d{6}Z/g, "X-Amz-Date=<amz-date>")
      .replace(
        /(X-Amz-Credential=[^&%]+(?:%2F|\/))\d{8}((?:%2F|\/))/g,
        "$1<date>$2",
      )
      .replace(/X-Amz-Signature=[0-9a-f]{64}/g, "X-Amz-Signature=<signature>")
      .replace(CUID, (cuid) => {
        let token = cuids.get(cuid);
        if (!token) {
          token = `<cuid:${cuids.size + 1}>`;
          cuids.set(cuid, token);
        }
        return token;
      })
      .replace(ISO, (iso) => {
        const hasZone = /(?:Z|[+-]\d{2}:?\d{2})$/.test(iso);
        const ms = Date.parse(
          hasZone ? iso.replace(" ", "T") : `${iso.replace(" ", "T")}Z`,
        );
        return Number.isFinite(ms) && isRecent(ms) ? "<now>" : iso;
      });

  const value = (input: unknown, key?: string): unknown => {
    if (typeof input === "string") {
      if (key === "nextCursor" || key === "prevCursor") {
        const cursor = decodeCursor(input);
        if (cursor) {
          const ms = isRecent(cursor.ms) ? "<now>" : String(cursor.ms);
          return `cursor(${string(cursor.id)}@${ms})`;
        }
      }
      if (key === "pathname") return string(input.replace(/^\/api(?=\/)/, ""));
      return string(input);
    }
    if (Array.isArray(input)) return input.map((item) => value(item));
    if (input && typeof input === "object") {
      return Object.fromEntries(
        Object.entries(input).map(([k, v]) => [k, value(v, k)]),
      );
    }
    return input;
  };

  const headers = (raw: Headers) => {
    const resets = new Map<string, string>();
    const result: Record<string, string> = {};
    for (const name of KEPT_HEADERS) {
      const header = raw.get(name);
      if (header === null) continue;
      if (RESET_HEADERS.has(name)) {
        let token = resets.get(header);
        if (!token) {
          token = resets.size === 0 ? "<reset>" : `<reset:${resets.size + 1}>`;
          resets.set(header, token);
        }
        result[name] = token;
      } else if (name === "location") {
        result[name] = "<present>";
      } else {
        result[name] = header;
      }
    }
    for (const name of [...raw.keys()].sort()) {
      if (!KEPT.has(name) && !TRANSPORT_HEADERS.has(name)) {
        result[name] = "<present>";
      }
    }
    return result;
  };

  return { value, headers };
};

/** Pretty JSON with stable layout: the form goldens are stored and compared in. */
export const stableJson = (value: unknown) =>
  `${JSON.stringify(value, null, 2)}\n`;

export const normalizeRecording = (
  recording: Recording,
  normalizer: ReturnType<typeof createNormalizer>,
): Recording => normalizer.value(recording) as Recording;
