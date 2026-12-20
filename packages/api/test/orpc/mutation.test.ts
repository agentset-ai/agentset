/**
 * Mutation check of the REST boundary: drop one piece at a time and replay
 * the REST cases (./rest-cases.ts). Every piece must break the cases that
 * depend on it, so none of them is dead weight that a later refactor could
 * drop unnoticed.
 */
import type { OpenAPIHandlerOptions } from "@orpc/openapi/fetch";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { BaseContext } from "../../src/orpc/context";
import type { Boundary } from "./harness";
import type { Case } from "./rest-cases";
import { loadBoundary, unmockBoundary } from "./harness";
import { CASES, failedChecks } from "./rest-cases";

type Options = OpenAPIHandlerOptions<BaseContext>;

const ids = (cases: Case[]) => cases.map((c) => c.id);
const byId = (...wanted: string[]) =>
  CASES.filter((c) => wanted.includes(c.id));

describe("REST boundary mutations", () => {
  let b: Boundary;

  beforeAll(async () => {
    b = await loadBoundary("us");
  });
  afterAll(unmockBoundary);

  const failingWith = async (options: Options) => {
    const handle = b.rest.createRestHandler(b.router, options);
    const failing: string[] = [];
    for (const c of CASES) {
      const { failed } = await failedChecks(b, handle, c, "api");
      if (failed.length > 0) failing.push(c.id);
    }
    return failing;
  };

  // fresh options per handler: plugins add their interceptors to them
  const without = (drop: (options: Options) => Partial<Options>) => {
    const options = b.rest.restHandlerOptions();
    return { ...options, ...drop(options) };
  };

  /** Error responses the procedure produces (not the mount's 404/405). */
  const errorCases = async () => {
    const out: Case[] = [];
    for (const c of CASES) {
      const { status } = await c.expect(b);
      if (status >= 400 && !c.id.startsWith("H")) out.push(c);
    }
    return out;
  };

  const successCases = async () => {
    const out: Case[] = [];
    for (const c of CASES) {
      const { status, body } = await c.expect(b);
      if (status < 300 && body !== "") out.push(c);
    }
    return out;
  };

  it("passes every case with all the pieces", async () => {
    expect(await failingWith(b.rest.restHandlerOptions())).toEqual([]);
  });

  it("needs the query normalizer: last value wins, statuses add up, bracket keys ignored", async () => {
    const failing = await failingWith(
      without(({ interceptors = [] }) => ({
        interceptors: interceptors.filter(
          (i) => i !== b.rest.legacyQueryInterceptor,
        ),
      })),
    );
    expect(failing).toEqual(
      expect.arrayContaining(ids(byId("A6b", "A7", "A7b", "A13"))),
    );
  });

  it("needs the raw body decoder: JSON whatever the content type, legacy check order", async () => {
    const failing = await failingWith(
      without(({ interceptors = [] }) => ({
        interceptors: interceptors.filter(
          (i) => i !== b.rest.legacyBodyInterceptor,
        ),
      })),
    );
    expect(failing).toEqual(
      expect.arrayContaining(
        ids(
          byId(
            "B5",
            "B6",
            "B6b",
            "B8",
            "B9",
            "B14b",
            "B17",
            "C1",
            "C2",
            "C3",
            "C4",
            "C5",
            "C6",
            "C7",
            "C8",
            "E2",
            "F8",
          ),
        ),
      ),
    );
  });

  it("needs the error interceptor on every error", async () => {
    // first, so it also maps what the request interceptors throw
    expect(b.rest.restHandlerOptions().interceptors?.[0]).toHaveProperty(
      "name",
      "legacyErrorInterceptor",
    );
    const failing = await failingWith(
      without(({ interceptors = [] }) => ({
        interceptors: interceptors.slice(1),
      })),
    );
    expect(failing).toEqual(expect.arrayContaining(ids(await errorCases())));
  });

  it("needs the legacy error body encoder on every error", async () => {
    const failing = await failingWith(
      without(() => ({ customErrorResponseBodyEncoder: undefined })),
    );
    expect(failing).toEqual(expect.arrayContaining(ids(await errorCases())));
  });

  it("needs the envelope on every success", async () => {
    const failing = await failingWith(
      without(() => ({ clientInterceptors: [] })),
    );
    expect(failing).toEqual(expect.arrayContaining(ids(await successCases())));
  });

  it("needs the internal-procedure filter: default routes are no REST routes", async () => {
    const failing = await failingWith(without(() => ({ filter: undefined })));
    expect(failing).toEqual(ids(byId("H7b")));
  });
});
