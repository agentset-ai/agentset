import { globalSlot } from "./state";

export interface PostHogEvent {
  type: "capture" | "groupIdentify" | "identify";
  [key: string]: unknown;
}

/** Captures what posthog-node would send. */
export const posthogSink = globalSlot("posthog", () => ({
  events: [] as PostHogEvent[],
  clients: 0,
  shutdowns: 0,
  reset() {
    this.events = [];
    this.clients = 0;
    this.shutdowns = 0;
  },
}));

export class FakePostHog {
  constructor(
    readonly apiKey: string,
    readonly options?: Record<string, unknown>,
  ) {
    posthogSink.clients++;
  }

  capture(event: Record<string, unknown>) {
    posthogSink.events.push({ type: "capture", ...event });
  }

  groupIdentify(event: Record<string, unknown>) {
    posthogSink.events.push({ type: "groupIdentify", ...event });
  }

  identify(event: Record<string, unknown>) {
    posthogSink.events.push({ type: "identify", ...event });
  }

  async flush() {
    return undefined;
  }

  async shutdown() {
    posthogSink.shutdowns++;
  }
}

/** `vi.mock("posthog-node", posthogMock)` */
export const posthogMock = () => ({ PostHog: FakePostHog });
