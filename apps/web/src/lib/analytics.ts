import type { PostHog } from "posthog-js";
import { env } from "@/env.client";

import { REGION_FEATURES } from "@agentset/utils";

type LogEventOptions = {
  sendInstantly?: boolean;
};

let posthogPromise: Promise<PostHog> | undefined;

// posthog-js is only loaded in regions with product analytics. All callers
// share one promise, so calls run in order (init first, from the client
// entry: instrumentation-client on Next, src/client.tsx on Start).
export const loadPosthog = () => {
  if (!REGION_FEATURES.productAnalytics) return;

  posthogPromise ??= import("posthog-js").then((mod) => mod.default);
  return posthogPromise;
};

export const logEvent = (
  event: string,
  properties?: Record<string, any>,
  { sendInstantly }: LogEventOptions = {},
) => {
  void loadPosthog()?.then((posthog) => {
    posthog.capture(event, properties, { send_instantly: sendInstantly });
  });
};

/** Called once by the client entry, before anything captures. */
export const initPosthog = () => {
  const posthogKey = env.NEXT_PUBLIC_POSTHOG_KEY;
  if (!posthogKey) return;

  void loadPosthog()?.then((posthog) => {
    posthog.init(posthogKey, {
      defaults: "2025-05-24",
      api_host: "/_proxy/posthog/ingest",
      ui_host: "https://us.posthog.com",
      // lazy scripts (surveys, recorder) go in <head>, not before the first
      // <body> script: React hydrates the whole document, adopts a script
      // injected there as its own, and when PostHog removes one that failed
      // to load, the next navigation throws on insertBefore
      external_scripts_inject_target: "head",
    });
  });
};
