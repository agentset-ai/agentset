/**
 * Which hosting a Start hosting page looks up for its `$site` param
 * (lib/start/hosting.server.ts): a custom domain only on that host, its
 * host normalized once (findHostingPage normalizes the value again, so a
 * value that still normalizes differently would match another hosting).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const findHostingPage = vi.fn();
const getHostingPageAccess = vi.fn();
const request = { headers: new Headers() };

const HOSTING = {
  id: "hosting-1",
  namespaceId: "ns-1",
  slug: "docs",
  title: "Docs",
  logo: null,
  ogTitle: null,
  ogDescription: null,
  ogImage: null,
  welcomeMessage: null,
  exampleQuestions: [],
  exampleSearchQueries: [],
  citationMetadataPath: null,
  searchEnabled: true,
  protected: false,
  namespace: { organization: { name: "Acme" } },
};

const load = async (host: string, site: string) => {
  request.headers = new Headers({ host });
  const { loadHostingPage } = await import("@/lib/start/hosting.server");
  return loadHostingPage(site);
};

beforeEach(() => {
  vi.resetModules();
  findHostingPage.mockReset().mockResolvedValue(HOSTING);
  getHostingPageAccess.mockReset().mockResolvedValue("ok");
  vi.doMock("@agentset/api/hosting/page", () => ({
    findHostingPage,
    getHostingPageAccess,
  }));
  vi.doMock("@tanstack/react-start/server", () => ({
    getRequestHeaders: () => request.headers,
    setCookie: vi.fn(),
  }));
  // the auth module (its path moves with L3-11); protected hostings only
  const auth = () => ({ loadSessionForHost: vi.fn() });
  vi.doMock("@/lib/auth", auth);
  vi.doMock("@/lib/start/auth", auth);
});

afterEach(() => {
  vi.doUnmock("@agentset/api/hosting/page");
  vi.doUnmock("@tanstack/react-start/server");
  vi.doUnmock("@/lib/auth");
  vi.doUnmock("@/lib/start/auth");
});

describe("loadHostingPage on a custom domain", () => {
  it("looks up the request host, normalized once", async () => {
    const page = await load("WWW.Docs.Example.com", "d.docs.example.com");

    expect(page.status).toBe("ok");
    expect(findHostingPage).toHaveBeenCalledExactlyOnceWith({
      mode: "domain",
      value: "docs.example.com",
    });
  });

  it("finds nothing for a host that still starts with www. once normalized", async () => {
    // www.www.docs.example.com normalizes to www.docs.example.com, which is
    // not the hosting of docs.example.com
    const page = await load(
      "www.www.docs.example.com",
      "d.www.docs.example.com",
    );

    expect(page).toEqual({ status: "not-found" });
    expect(findHostingPage).not.toHaveBeenCalled();
  });

  it("finds nothing for another host's site param", async () => {
    const page = await load("www.docs.example.com", "d.www.docs.example.com");

    expect(page).toEqual({ status: "not-found" });
    expect(findHostingPage).not.toHaveBeenCalled();
  });
});

describe("loadHostingPage for a value no hosting can have", () => {
  const APP = "preview-abc.vercel.app";

  it.each([
    ["a NUL byte", "s.\u0000x"],
    ["a control character", "s.docs\u001f"],
    ["a DEL character", "s.do\u007fcs"],
    ["an empty slug", "s."],
    ["a slug longer than a host name", `s.${"x".repeat(254)}`],
    ["a 320-character slug", `s.${"x".repeat(320)}`],
  ])("is not found without a lookup: %s", async (_label, site) => {
    const page = await load(APP, site);

    expect(page).toEqual({ status: "not-found" });
    expect(findHostingPage).not.toHaveBeenCalled();
  });

  it("looks up a slug as long as a host name", async () => {
    const slug = "x".repeat(253);
    const page = await load(APP, `s.${slug}`);

    expect(page.status).toBe("ok");
    expect(findHostingPage).toHaveBeenCalledExactlyOnceWith({
      mode: "slug",
      value: slug,
    });
  });

  it("is not found without a lookup: a custom domain longer than a host name", async () => {
    const host = `${"a".repeat(250)}.example.com`;
    const page = await load(host, `d.${host}`);

    expect(page).toEqual({ status: "not-found" });
    expect(findHostingPage).not.toHaveBeenCalled();
  });
});
