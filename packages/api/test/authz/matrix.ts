/**
 * G-authz: every RPC procedure × principal → the expected outcome (R:RT
 * §4.4), plus secret-leak checks on every output a principal receives.
 * Returns failures as text so the self-test can show that each kind of
 * mistake is caught.
 */
import type { AnyProcedure } from "@orpc/server";

import type {
  ContractMeta,
  MemberRole,
  ProcedureScope,
} from "@agentset/api-contract";
import type { Region } from "@agentset/test-utils/region";

import type { Seeder, UserAlias } from "./world";
import {
  CRAWL_SECRET,
  DEFAULT_API_KEY,
  PROVIDER_KEY,
  VECTOR_STORE_KEY,
  WEBHOOK_SECRET,
  WORLD,
} from "./world";

/** The test session cookie; its value is a user alias (see ./harness.ts). */
export const SESSION_COOKIE = "authz-session";

export interface RowIds {
  /** The scenario's namespace, prefixed. */
  namespaceId: string;
  /** The scenario's organization, prefixed. */
  organizationId: string;
  /** The scenario organization's slug (`organizationSlug` procedures). */
  organizationSlug: string;
}

/** How a procedure is authorized; one per procedure of the router. */
export interface Row {
  /**
   * `namespace`: acts on `{namespaceId}`; `organization`: on
   * `x-organization-id`; `organizationSlug`: on `orgSlug` in the input;
   * `user`: on the signed-in user only (any session may call it).
   */
  scope: ProcedureScope;
  /** Must equal the procedure's `meta.minRole` (default `member`). */
  minRole: MemberRole;
  /** A valid input for the world. */
  input?: (ids: RowIds) => unknown;
  /** Rows the call needs on top of the world. */
  seed?: (seed: Seeder) => Promise<unknown>;
  /** Secrets the output carries for admins and owners (default none). */
  revealsToAdmins?: readonly ("webhookSecret" | "apiKey")[];
  /** What an authorized caller gets where the procedure is not offered (default ok). */
  unavailableIn?: Partial<Record<Region, ErrorShape>>;
}

export type Rows = Record<string, Row>;

interface ErrorShape {
  code: string;
  status: number;
  message: string;
}

export type Outcome =
  { ok: true; output: unknown } | ({ ok: false } & ErrorShape);

type Expected = "ok" | "skip" | ErrorShape;

interface Scenario {
  name: string;
  user?: UserAlias;
  apiKey?: boolean;
  target: "own" | "otherOrg" | "deleting";
}

/** The principals of LEAN-PLAN §1.3 G-authz. */
export const SCENARIOS: Scenario[] = [
  { name: "no session", target: "own" },
  { name: "API key on RPC", apiKey: true, target: "own" },
  { name: "non-member", user: "outsider", target: "own" },
  { name: "other org's id", user: "member", target: "otherOrg" },
  { name: "DELETING namespace", user: "owner", target: "deleting" },
  { name: "member", user: "member", target: "own" },
  { name: "admin", user: "admin", target: "own" },
  { name: "owner", user: "owner", target: "own" },
];

const ROLE_OF: Partial<Record<UserAlias, MemberRole>> = {
  member: "member",
  admin: "admin",
  owner: "owner",
};
const RANK: Record<MemberRole, number> = { member: 0, admin: 1, owner: 2 };

const UNAUTHORIZED: ErrorShape = {
  code: "unauthorized",
  status: 401,
  message: "Unauthorized",
};
const FORBIDDEN: ErrorShape = {
  code: "forbidden",
  status: 403,
  message: "You don't have permission to do this in this organization.",
};
const notFound = (row: Row): ErrorShape => ({
  code: "not_found",
  status: 404,
  message:
    row.scope === "namespace"
      ? "Namespace not found"
      : "Organization not found",
});

export const expectedOutcome = (
  row: Row,
  scenario: Scenario,
  region: Region = "us",
): Expected => {
  if (!scenario.user) return UNAUTHORIZED;
  if (scenario.target === "deleting" && row.scope !== "namespace") {
    return "skip";
  }
  // no organization to belong to: every signed-in user
  if (row.scope === "user") return "ok";
  const role = scenario.target === "own" ? ROLE_OF[scenario.user] : undefined;
  if (!role) return notFound(row);
  if (RANK[role] < RANK[row.minRole]) return FORBIDDEN;
  return row.unavailableIn?.[region] ?? "ok";
};

const idsFor = (target: Scenario["target"]): RowIds => {
  const namespace = {
    own: WORLD.namespace,
    otherOrg: WORLD.otherNamespace,
    deleting: WORLD.deleting,
  }[target];
  const organization = target === "otherOrg" ? WORLD.otherOrg : WORLD.org;
  return {
    namespaceId: `ns_${namespace}`,
    organizationId: `org_${organization}`,
    // the world's slugs are its ids
    organizationSlug: organization,
  };
};

/** Secrets in an output the principal must not receive. */
export const leaks = (row: Row, role: MemberRole, output: unknown) => {
  const text = JSON.stringify(output ?? null);
  const isAdmin = RANK[role] >= RANK.admin;
  const found: string[] = [];
  if (text.includes(PROVIDER_KEY) || text.includes(VECTOR_STORE_KEY)) {
    found.push("raw provider apiKey (S-4)");
  }
  if (text.includes(CRAWL_SECRET) && !isAdmin) {
    found.push("raw CRAWL header value (S-8)");
  }
  if (
    text.includes(WEBHOOK_SECRET) &&
    !(isAdmin && row.revealsToAdmins?.includes("webhookSecret"))
  ) {
    found.push("webhook secret (RT-S3)");
  }
  if (
    (text.includes(WORLD.apiKey) || text.includes(DEFAULT_API_KEY)) &&
    !(isAdmin && row.revealsToAdmins?.includes("apiKey"))
  ) {
    found.push("raw API key (S-6)");
  }
  return found;
};

const show = (outcome: Outcome | Expected) => {
  if (typeof outcome === "string") return outcome;
  if ("ok" in outcome && outcome.ok) return "ok";
  const { status, code, message } = outcome;
  return `${status} ${code} "${message}"`;
};

const matches = (outcome: Outcome, expected: Expected) =>
  expected === "ok"
    ? outcome.ok
    : expected !== "skip" &&
      !outcome.ok &&
      outcome.code === expected.code &&
      outcome.status === expected.status &&
      outcome.message === expected.message;

export interface ProcedureEntry {
  /** Dotted keys from the router root, e.g. `public.namespaces.get`. */
  path: string;
  procedure: AnyProcedure;
}

/** Rows ↔ procedures, and each row against the procedure's meta and route. */
export const rowFailures = (procedures: ProcedureEntry[], rows: Rows) => {
  const failures: string[] = [];
  const paths = new Set(procedures.map((p) => p.path));
  for (const { path, procedure } of procedures) {
    const row = rows[path];
    if (!row) {
      failures.push(`${path}: no authz row`);
      continue;
    }
    const { meta, route } = procedure["~orpc"] as {
      meta: ContractMeta;
      route: { path?: string };
    };
    const minRole = meta.minRole ?? "member";
    if (row.minRole !== minRole) {
      failures.push(
        `${path}: row says minRole ${row.minRole}, meta says ${minRole}`,
      );
    }
    // what the procedure acts on: its route, else meta.scope (scopeOf)
    if (route.path !== undefined) {
      const scope = route.path.includes("{namespaceId}")
        ? "namespace"
        : "organization";
      if (row.scope !== scope) {
        failures.push(
          `${path}: row scope ${row.scope} does not fit ${route.path}`,
        );
      }
      if (meta.scope !== undefined && meta.scope !== scope) {
        failures.push(
          `${path}: meta scope ${meta.scope} does not fit ${route.path}`,
        );
      }
    } else if (row.scope !== (meta.scope ?? "organization")) {
      failures.push(
        `${path}: row says scope ${row.scope}, meta says ${meta.scope ?? "organization"}`,
      );
    }
    // every user may call it: it must not name anything to act on
    if (meta.scope === "user" && procedure["~orpc"].inputSchema) {
      failures.push(`${path}: user-scoped procedure takes an input`);
    }
  }
  for (const path of Object.keys(rows)) {
    if (!paths.has(path)) failures.push(`${path}: row without a procedure`);
  }
  return failures;
};

export interface MatrixTarget {
  procedures: ProcedureEntry[];
  rows: Rows;
  /** One RPC call as the browser makes it. */
  call: (
    path: string,
    input: unknown,
    headers: Record<string, string>,
  ) => Promise<Outcome>;
  /** Fresh world before every call; returns its seeder. */
  reset: () => Promise<Seeder>;
  /** Run only these procedures (default all). */
  only?: readonly string[];
  /** The deployment's region, for `unavailableIn` (default us). */
  region?: Region;
}

/** Every procedure × scenario; empty when all pass. */
export const matrixFailures = async ({
  procedures,
  rows,
  call,
  reset,
  only,
  region,
}: MatrixTarget) => {
  const failures: string[] = [];
  for (const { path } of procedures) {
    const row = rows[path];
    if (!row || (only && !only.includes(path))) continue;
    for (const scenario of SCENARIOS) {
      const expected = expectedOutcome(row, scenario, region);
      if (expected === "skip") continue;

      const seed = await reset();
      await row.seed?.(seed);
      const ids = idsFor(scenario.target);
      const headers: Record<string, string> = {
        "x-organization-id": ids.organizationId,
      };
      if (scenario.apiKey) headers.authorization = `Bearer ${WORLD.apiKey}`;
      if (scenario.user) headers.cookie = `${SESSION_COOKIE}=${scenario.user}`;

      const outcome = await call(path, row.input?.(ids), headers);
      if (!matches(outcome, expected)) {
        failures.push(
          `${path} × ${scenario.name}: expected ${show(expected)}, got ${show(outcome)}`,
        );
      }
      const role = scenario.user && ROLE_OF[scenario.user];
      if (outcome.ok && role) {
        for (const leak of leaks(row, role, outcome.output)) {
          failures.push(`${path} × ${scenario.name}: leaks ${leak}`);
        }
      }
    }
  }
  return failures;
};

/** Where a procedure's key path could be tried on the REST mount. */
const keyPathUrls = (path: string) => {
  const keys = path.split(".").join("/");
  return [
    `http://localhost:3000/api/v1/${keys}`,
    `http://api.localhost:3000/v1/${keys}`,
    // the handler itself, past the Next mount: no default routes either
    `http://localhost:3000/api/${keys}`,
    `http://api.localhost:3000/${keys}`,
  ];
};

/** Every procedure's key path on the REST handler → JSON 404 (M-1). */
export const restKeyPathFailures = async (
  handleRest: (request: Request) => Promise<Response>,
  procedures: ProcedureEntry[],
) => {
  const failures: string[] = [];
  for (const { path } of procedures) {
    for (const url of keyPathUrls(path)) {
      for (const method of ["POST", "GET"]) {
        const response = await handleRest(
          new Request(url, {
            method,
            headers: {
              authorization: `Bearer ${WORLD.apiKey}`,
              "content-type": "application/json",
            },
            body: method === "POST" ? "{}" : undefined,
          }),
        );
        const body = await response.text();
        if (
          response.status !== 404 ||
          response.headers.get("content-type") !== "application/json" ||
          !body.includes('"code":"not_found"')
        ) {
          failures.push(
            `${method} ${url}: ${response.status} ${body.slice(0, 80)}`,
          );
        }
      }
    }
  }
  return failures;
};
