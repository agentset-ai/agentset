import { describe, expect, it } from "vitest";

import { normalizeHost } from "../src/hosting/normalize-host";

describe("normalizeHost", () => {
  it.each<[string, string]>([
    ["docs.example.com", "docs.example.com"],
    ["Docs.Example.COM", "docs.example.com"],
    ["www.docs.example.com", "docs.example.com"],
    // lowercased before www. is stripped (R:SS §5.3a)
    ["WWW.Docs.Example.com", "docs.example.com"],
    ["Www.docs.example.com", "docs.example.com"],
    // one www. only, and only as a label
    ["www.www.docs.example.com", "www.docs.example.com"],
    ["wwwx.docs.example.com", "wwwx.docs.example.com"],
    ["www-docs.example.com", "www-docs.example.com"],
    ["docs.www.example.com", "docs.www.example.com"],
    // ports stay: local and e2e hosts carry them
    ["acme.localhost:3000", "acme.localhost:3000"],
    ["WWW.Acme.localhost:3000", "acme.localhost:3000"],
    ["localhost:3000", "localhost:3000"],
    // a trailing dot stays, so routing never serves a host the session
    // binding (exact host) and the auth instances treat as another one
    ["docs.example.com.", "docs.example.com."],
    [" docs.example.com ", "docs.example.com"],
  ])("%j → %j", (host, expected) => {
    expect(normalizeHost(host)).toBe(expected);
  });
});
