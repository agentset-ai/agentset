import { createCounter, globalSlot } from "./state";

export interface StripeCall {
  method: string;
  args: unknown[];
}

/**
 * Records every `stripe.<resource>.<method>(...)` call. Responses come from
 * `responses[method]` (value or function of the args), else a stub object.
 */
interface StripeFake {
  calls: StripeCall[];
  responses: Record<string, unknown>;
  nextId: (prefix: string) => string;
  reset: () => void;
}

export const stripeFake = globalSlot("stripe", (): StripeFake => {
  const ids = createCounter();
  return {
    calls: [],
    responses: {},
    nextId: (prefix: string) => ids.next(`${prefix}_test_`),
    reset() {
      this.calls = [];
      this.responses = {};
      ids.reset();
    },
  };
});

const resourceProxy = (path: string[]): unknown =>
  new Proxy(() => undefined, {
    get: (_target, prop) =>
      typeof prop === "string" && prop !== "then"
        ? resourceProxy([...path, prop])
        : undefined,
    apply: async (_target, _this, args: unknown[]) => {
      const method = path.join(".");
      stripeFake.calls.push({ method, args });
      const response = stripeFake.responses[method];
      if (typeof response === "function")
        return (response as (...a: unknown[]) => unknown)(...args);
      if (response !== undefined) return response;
      const resource = path.at(-2) ?? "object";
      return {
        id: stripeFake.nextId(resource.replace(/s$/, "")),
        object: resource,
      };
    },
  });

export class FakeStripe {
  constructor(
    readonly apiKey?: string,
    readonly options?: Record<string, unknown>,
  ) {
    return resourceProxy([]) as FakeStripe;
  }
}

/** `vi.mock("stripe", stripeMock)` */
export const stripeMock = () => ({ default: FakeStripe, Stripe: FakeStripe });
