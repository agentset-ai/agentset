import { afterEach, describe, expect, it, vi } from "vitest";

import { mockWebEnv } from "./helpers/env";

type Region = "us" | "eu";

const ENV = {
  NODE_ENV: "development",
  VERCEL_PROJECT_ID: "prj_test",
  VERCEL_TEAM_ID: "team_test",
  VERCEL_API_TOKEN: "token",
};

const mockCommon = (region: Region, domainExists = false) => {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_DEPLOYMENT_REGION", region);
  mockWebEnv(() => ({ env: ENV }));
  vi.doMock("@agentset/api/env", () => ({ env: ENV }));

  const query = {
    domain: {
      findFirst: vi.fn(() =>
        Promise.resolve(domainExists ? { slug: "taken" } : undefined),
      ),
    },
  };
  vi.doMock("@agentset/db/client", () => ({ drizzleDb: { query } }));
};

const loadValidateDomain = async (region: Region) => {
  mockCommon(region);
  return (await import("@agentset/api/domains/utils")).validateDomain;
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  for (const path of [
    "@/env.client",
    "@/env.server",
    "@agentset/api/env",
    "@agentset/db/client",
  ]) {
    vi.doUnmock(path);
  }
});

describe("validateDomain", () => {
  it("applies no EU domain rules on us", async () => {
    const validateDomain = await loadValidateDomain("us");

    expect(await validateDomain("docs.example.com")).toEqual({ error: null });
  });

  it.each([
    "agentset.ai",
    "docs.agentset.ai",
    "a.b.agentset.ai",
    "EU.AGENTSET.AI",
  ])("rejects %s on eu", async (domain) => {
    const validateDomain = await loadValidateDomain("eu");

    expect(await validateDomain(domain)).toEqual({
      error: "agentset.ai domains can't be used as custom domains.",
      code: "unprocessable_entity",
    });
  });

  it.each(["docs.example.com", "agentset.ai.example.com", "myagentset.ai"])(
    "accepts %s on eu",
    async (domain) => {
      const validateDomain = await loadValidateDomain("eu");

      expect(await validateDomain(domain)).toEqual({ error: null });
    },
  );
});

describe("isDomainOnProject", () => {
  it.each<[string, object, boolean]>([
    ["on this project", { name: "docs.example.com", verified: true }, true],
    [
      "not on this project",
      { error: { code: "not_found", message: "Not found" } },
      false,
    ],
  ])("is %s", async (_label, response, expected) => {
    mockCommon("eu");
    const fetchMock = vi.fn(() => Promise.resolve(Response.json(response)));
    vi.stubGlobal("fetch", fetchMock);

    const { isDomainOnProject } =
      await import("@agentset/api/domains/get-domain-response");

    expect(await isDomainOnProject("Docs.Example.com")).toBe(expected);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.vercel.com/v9/projects/prj_test/domains/docs.example.com?teamId=team_test",
      expect.objectContaining({ method: "GET" }),
    );
  });
});
