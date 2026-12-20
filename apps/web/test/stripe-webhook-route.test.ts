import { afterEach, describe, expect, it, vi } from "vitest";

import { mockWebEnv } from "./helpers/env";

const DIR = "@/app/api/(internal-api)/stripe/webhook";
const HANDLERS = [
  ["checkout-session-completed", "checkoutSessionCompleted"],
  ["customer-subscription-updated", "customerSubscriptionUpdated"],
  ["customer-subscription-deleted", "customerSubscriptionDeleted"],
  ["invoice-payment-failed", "invoicePaymentFailed"],
  ["invoice-payment-succeeded", "invoicePaymentSucceeded"],
] as const;

const loadRoute = async (webhookSecret: string) => {
  vi.resetModules();

  const constructEvent = vi.fn(() => ({
    id: "evt_1",
    type: "customer.created",
    data: { object: {} },
  }));
  mockWebEnv(() => ({
    env: { STRIPE_WEBHOOK_SECRET: webhookSecret },
  }));
  vi.doMock("@agentset/api/log", () => ({ log: vi.fn() }));
  vi.doMock("@agentset/stripe", () => ({
    stripe: { webhooks: { constructEvent } },
  }));
  for (const [file, handler] of HANDLERS) {
    vi.doMock(`${DIR}/${file}`, () => ({ [handler]: vi.fn() }));
  }

  const { POST } =
    await import("@/app/api/(internal-api)/stripe/webhook/route");
  return { POST, constructEvent };
};

const webhookRequest = (headers: Record<string, string> = {}) =>
  new Request("https://app.example.com/api/stripe/webhook", {
    method: "POST",
    body: "{}",
    headers,
  });

afterEach(() => {
  vi.restoreAllMocks();
  vi.doUnmock("@/env.client");
  vi.doUnmock("@/env.server");
  vi.doUnmock("@agentset/api/log");
  vi.doUnmock("@agentset/stripe");
  for (const [file] of HANDLERS) vi.doUnmock(`${DIR}/${file}`);
});

describe("stripe webhook verification", () => {
  it("rejects requests without a signature", async () => {
    const { POST, constructEvent } = await loadRoute("whsec_test");

    const res = await POST(webhookRequest());

    expect(res).toBeInstanceOf(Response);
    expect(res.status).toBe(400);
    expect(await res.text()).toBe(
      "Webhook Error: Unable to verify the request",
    );
    expect(constructEvent).not.toHaveBeenCalled();
  });

  it("rejects requests while webhooks aren't configured", async () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    const { POST, constructEvent } = await loadRoute("");

    const res = await POST(webhookRequest({ "Stripe-Signature": "sig" }));

    expect(res.status).toBe(400);
    expect(constructEvent).not.toHaveBeenCalled();
    expect(consoleError).toHaveBeenCalledWith(
      "STRIPE_WEBHOOK_SECRET is not set",
    );
  });

  it("verifies signed requests", async () => {
    const { POST, constructEvent } = await loadRoute("whsec_test");

    const res = await POST(webhookRequest({ "Stripe-Signature": "sig" }));

    expect(constructEvent).toHaveBeenCalledWith("{}", "sig", "whsec_test");
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("Unsupported event, skipping...");
  });
});
