import { createCounter, globalSlot } from "./state";

/** Collects emails instead of sending them. */
export const resendSink = globalSlot("resend", () => {
  const ids = createCounter();
  return {
    emails: [] as Record<string, unknown>[],
    nextId: () => ids.next("email_test_"),
    reset() {
      this.emails = [];
      ids.reset();
    },
  };
});

export class FakeResend {
  constructor(readonly apiKey?: string) {}

  emails = {
    send: async (email: Record<string, unknown>) => {
      resendSink.emails.push(email);
      return { data: { id: resendSink.nextId() }, error: null };
    },
  };

  batch = {
    send: async (emails: Record<string, unknown>[]) => {
      resendSink.emails.push(...emails);
      return {
        data: { data: emails.map(() => ({ id: resendSink.nextId() })) },
        error: null,
      };
    },
  };
}

/** `vi.mock("resend", resendMock)` */
export const resendMock = () => ({ Resend: FakeResend });
