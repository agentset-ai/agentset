import { logAiSdkWarnings } from "@/lib/ai-sdk-warnings";
import { describe, expect, it, vi } from "vitest";

const checkRuntimeTimezone = vi.hoisted(() => vi.fn());
const fetch = vi.hoisted(() => vi.fn((_: Request) => new Response("ok")));
vi.mock("@agentset/db/timezone", () => ({ checkRuntimeTimezone }));
vi.mock("@tanstack/react-start/server-entry", () => ({
  default: { fetch },
  createServerEntry: (entry: unknown) => entry,
}));
vi.mock("@/env.client", () => ({
  env: {
    NEXT_PUBLIC_APP_NAME: "Agentset",
    NEXT_PUBLIC_APP_SHORT_DOMAIN: "agentset.ai",
    NEXT_PUBLIC_VERCEL_ENV: "production",
  },
}));

describe("Start server entry", () => {
  it("logs the runtime zone on the first request only, not at import (GR11)", async () => {
    const { default: entry } = await import("@/server");
    expect(checkRuntimeTimezone).not.toHaveBeenCalled();
    expect(globalThis.AI_SDK_LOG_WARNINGS).toBeUndefined();

    for (let i = 0; i < 2; i++) {
      const res = await entry.fetch(new Request("http://localhost/"), {});
      expect(await res.text()).toBe("ok");
    }
    expect(checkRuntimeTimezone).toHaveBeenCalledExactlyOnceWith("web");
    expect(fetch).toHaveBeenCalledTimes(2);
    // the AI SDK's warnings stay on, minus the known noise
    expect(globalThis.AI_SDK_LOG_WARNINGS).toBe(logAiSdkWarnings);
  });

  it("hands Start a page load with text/html in its Accept", async () => {
    const { default: entry } = await import("@/server");
    const accept = (url: string) => {
      const request = new Request(url, {
        headers: { accept: "application/json" },
      });
      void entry.fetch(request, {});
      return fetch.mock.lastCall![0].headers.get("accept");
    };

    expect(accept("https://app.agentset.ai/acme")).toBe(
      "text/html, application/json",
    );
    expect(accept("https://app.agentset.ai/api/nope")).toBe("application/json");
  });
});
