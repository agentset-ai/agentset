import { afterEach, describe, expect, it, vi } from "vitest";

import type { Target } from "../scripts/guard";
import { assertTls, clientConfig, parseTarget } from "../scripts/guard";

const EU =
  "postgresql://u:p@aws-0-eu-central-1.pooler.supabase.com:5432/postgres";
const US = "postgresql://u:p@aws-0-us-east-1.pooler.supabase.com:5432/postgres";
const LOCAL = "postgresql://ci:ci@127.0.0.1:25132/agentset";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("parseTarget", () => {
  it.each(["us", "eu", "local"])("accepts %s", (value) => {
    expect(parseTarget(value)).toBe(value);
  });

  it.each([undefined, "", "EU", "prod", "self-host"])("refuses %s", (value) => {
    expect(() => parseTarget(value)).toThrow("usage: <us|eu|local>");
  });

  it("self-host only where the script takes it (migrate.ts, baseline.ts)", () => {
    expect(parseTarget("self-host", { selfHost: true })).toBe("self-host");
    expect(parseTarget("eu", { selfHost: true })).toBe("eu");
    expect(() => parseTarget("prod", { selfHost: true })).toThrow(
      "usage: <us|eu|local|self-host>",
    );
  });
});

describe("clientConfig", () => {
  it.each([undefined, "us", "eu"])(
    "eu: Supabase CA whatever NEXT_PUBLIC_DEPLOYMENT_REGION (%s)",
    (region) => {
      vi.stubEnv("NEXT_PUBLIC_DEPLOYMENT_REGION", region);
      const config = clientConfig("eu", EU);
      expect(config).toEqual({
        connectionString: EU,
        ssl: { ca: expect.stringContaining("BEGIN CERTIFICATE") as string },
      });
      // no rejectUnauthorized override: node verifies the chain and host name
      expect(config.ssl).not.toHaveProperty("rejectUnauthorized");
    },
  );

  it("us: Supabase CA", () => {
    expect(clientConfig("us", US).ssl).toEqual({ ca: expect.any(String) });
  });

  it.each<[Target, string, string]>([
    ["eu", US, "eu: DIRECT_URL does not point to an EU region host"],
    ["us", EU, "us: DIRECT_URL points to an EU region host"],
    [
      "eu",
      "postgresql://u:p@db.eu-central-1.example.com:5432/postgres",
      "eu: no CA for this host in src/ssl.ts",
    ],
    ["us", LOCAL, "us: no CA for this host in src/ssl.ts"],
    ["local", EU, "local: DIRECT_URL must point to a loopback host"],
  ])("%s %s: refused", (target, url, message) => {
    expect(() => clientConfig(target, url)).toThrow(message);
  });

  it.each([
    "?sslmode=disable",
    "?ssl=false",
    "?sslrootcert=x",
    "?host=10.0.0.1",
    "?options=-c%20x",
  ])(
    "refuses query parameters (%s): pg applies them over TLS and host",
    (search) => {
      for (const target of ["us", "eu", "local"] as const) {
        const url = { us: US, eu: EU, local: LOCAL }[target];
        expect(() => clientConfig(target, `${url}${search}`)).toThrow(
          "DIRECT_URL must not have query parameters",
        );
      }
    },
  );

  it.each<Target>(["us", "eu"])(
    "%s: refuses the transaction pooler",
    (target) => {
      const url = (target === "eu" ? EU : US).replace(":5432/", ":6543/");
      expect(() => clientConfig(target, url)).toThrow(
        "transaction pooler (6543)",
      );
    },
  );

  it.each<Target>(["us", "eu"])(
    "%s: session pooler port 5432 only (explicit or default)",
    (target) => {
      const url = target === "eu" ? EU : US;
      expect(clientConfig(target, url.replace(":5432/", "/")).ssl).toEqual({
        ca: expect.any(String),
      });
      for (const port of ["6432", "5433", "25132"]) {
        expect(() =>
          clientConfig(target, url.replace(":5432/", `:${port}/`)),
        ).toThrow(`${target}: DIRECT_URL must use port 5432`);
      }
    },
  );

  it.each([
    [undefined, "DIRECT_URL is required"],
    ["not a url", "DIRECT_URL is not a valid URL"],
    ["mysql://u:p@127.0.0.1:3306/x", "DIRECT_URL must be a postgresql:// URL"],
  ])("%s: refused", (url, message) => {
    expect(() => clientConfig("local", url)).toThrow(message);
  });

  it.each<[Target, string | undefined, string]>([
    ["local", undefined, "DATABASE_URL is required"],
    ["local", EU, "local: DATABASE_URL must point to a loopback host"],
    ["eu", US, "eu: DATABASE_URL does not point to an EU region host"],
    ["us", `${US}?sslmode=disable`, "DATABASE_URL must not have query"],
  ])("names the variable the script reads (%s %s)", (target, url, message) => {
    expect(() => clientConfig(target, url, "DATABASE_URL")).toThrow(message);
  });

  it("status.ts reads DATABASE_URL_RO", () => {
    expect(() => clientConfig("eu", US, "DATABASE_URL_RO")).toThrow(
      "eu: DATABASE_URL_RO does not point to an EU region host",
    );
    expect(clientConfig("eu", EU, "DATABASE_URL_RO").ssl).toEqual({
      ca: expect.any(String),
    });
  });

  it.each([
    LOCAL,
    "postgres://ci:ci@localhost:5432/agentset",
    "postgresql://ci:ci@[::1]:5432/agentset",
  ])("local: %s without TLS", (url) => {
    expect(clientConfig("local", url)).toEqual({ connectionString: url });
  });

  it.each([
    LOCAL,
    "postgresql://u:p@db.example.com:5432/agentset",
    "postgresql://u:p@db.example.com:5433/agentset?sslmode=verify-full",
    "postgresql://u:p@db.example.com/agentset?sslmode=disable",
  ])("self-host: %s as given (TLS as the URL says)", (url) => {
    expect(clientConfig("self-host", url)).toEqual({ connectionString: url });
  });

  it.each([
    US,
    EU,
    "postgresql://postgres:p@db.abcdefghijklmnop.supabase.co:5432/postgres",
    "postgresql://postgres:p@DB.abcdefghijklmnop.SUPABASE.CO:5432/postgres",
    "postgresql://postgres:p@db.abcdefghijklmnop.supabase.co.:5432/postgres",
  ])("self-host: %s gets the Supabase CA", (url) => {
    expect(clientConfig("self-host", url)).toEqual({
      connectionString: url,
      ssl: { ca: expect.stringContaining("BEGIN CERTIFICATE") },
    });
  });

  it.each([
    [US.replace(":5432/", ":6543/"), "transaction pooler (6543)"],
    ["mysql://u:p@db.example.com/x", "DIRECT_URL must be a postgresql:// URL"],
    [undefined, "DIRECT_URL is required"],
    [
      `${US}?sslmode=disable`,
      "self-host: DIRECT_URL points to Supabase and must not have query parameters",
    ],
    [
      `${EU}?sslmode=require`,
      "self-host: DIRECT_URL points to Supabase and must not have query parameters",
    ],
    [
      `${US}?host=db.example.com`,
      "self-host: DIRECT_URL points to Supabase and must not have query parameters",
    ],
  ])("self-host: refuses %s", (url, message) => {
    expect(() => clientConfig("self-host", url)).toThrow(message);
  });
});

describe("assertTls", () => {
  const client = (stream?: { encrypted?: boolean; authorized?: boolean }) => ({
    connection: { stream },
  });

  it.each<Target>(["us", "eu"])(
    "%s: passes on a verified TLS socket",
    (target) => {
      expect(() =>
        assertTls(target, client({ encrypted: true, authorized: true })),
      ).not.toThrow();
    },
  );

  it.each([
    [{ encrypted: false, authorized: false }],
    [{ encrypted: true, authorized: false }],
    [{}],
    [undefined],
  ])("us and eu: refuse a socket without verified TLS (%j)", (stream) => {
    for (const target of ["us", "eu"] as const) {
      expect(() => assertTls(target, client(stream))).toThrow(
        `${target}: connection is not using verified TLS`,
      );
    }
  });

  it.each<Target>(["local", "self-host"])(
    "%s without TLS config: accepts a plain socket",
    (target) => {
      expect(() =>
        assertTls(target, client({ encrypted: false })),
      ).not.toThrow();
    },
  );

  it("self-host with the Supabase CA: requires a verified TLS socket", () => {
    const { ssl } = clientConfig("self-host", US);
    expect(ssl).toBeTruthy();
    expect(() =>
      assertTls("self-host", client({ encrypted: true, authorized: true }), {
        ssl,
      }),
    ).not.toThrow();
    for (const stream of [
      { encrypted: false, authorized: false },
      { encrypted: true, authorized: false },
      undefined,
    ]) {
      expect(() => assertTls("self-host", client(stream), { ssl })).toThrow(
        "self-host: connection is not using verified TLS",
      );
    }
  });
});
