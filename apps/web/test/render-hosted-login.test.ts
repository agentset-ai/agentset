import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

// The package sources are compiled with the classic JSX runtime here
vi.stubGlobal("React", React);

type OtpState = {
  otp: string;
  otpSent: boolean;
  error: string | null;
  sendOtp: (email: string) => Promise<unknown>;
  verifyOtp: (vars: { email: string; code: string }) => void;
};

type CapturedProps = Record<string, unknown> & { children?: React.ReactNode };

const otpState = (overrides: Partial<OtpState> = {}) => ({
  otp: "",
  setOtp: vi.fn(),
  otpSent: false,
  error: null,
  sendOtp: vi.fn(() => Promise.resolve()),
  isSendingOtp: false,
  verifyOtp: vi.fn(),
  isVerifyingOtp: false,
  reset: vi.fn(),
  ...overrides,
});

// `email` stands in for an address typed on the email step: the form's
// email state (its first useState("")) starts with that value
const renderLoginForm = async (
  state: ReturnType<typeof otpState>,
  email?: string,
) => {
  vi.resetModules();
  vi.doMock("@/hooks/use-auth", () => ({ useOtpAuth: () => state }));
  if (email !== undefined) {
    vi.doMock("react", async (importOriginal) => {
      const actual = await importOriginal<typeof React>();
      let seeded = false;
      const useState = ((init: unknown) => {
        if (!seeded && init === "") {
          seeded = true;
          return [email, () => undefined];
        }
        return actual.useState(init);
      }) as typeof React.useState;
      return { ...actual, default: { ...actual, useState }, useState };
    });
  }
  const { LoginForm } =
    await import("@/features/hosting-site/components/login-form");
  return renderToStaticMarkup(React.createElement(LoginForm));
};

afterEach(() => {
  vi.doUnmock("react");
  vi.doUnmock("@/hooks/use-auth");
  vi.doUnmock("@agentset/ui/input-otp");
  vi.doUnmock("@agentset/ui/button");
});

describe("hosted login form", () => {
  it("shows a wrong-code error on the code step", async () => {
    const html = await renderLoginForm(
      otpState({ otpSent: true, error: "Invalid OTP" }),
    );

    expect(html).toContain("Enter your code");
    expect(html).toContain("Invalid OTP");
  });

  it("shows a send error on the email step", async () => {
    const html = await renderLoginForm(
      otpState({ error: "Too many requests" }),
    );

    expect(html).toContain("Send login code");
    expect(html).toContain("Too many requests");
  });

  it("verifies the completed code, not the code as the email", async () => {
    let inputOtp: CapturedProps = {};
    vi.doMock("@agentset/ui/input-otp", () => ({
      InputOTP: (props: CapturedProps) => {
        inputOtp = props;
        return null;
      },
      InputOTPGroup: () => null,
      InputOTPSlot: () => null,
    }));
    const state = otpState({ otpSent: true });

    await renderLoginForm(state);
    (inputOtp.onComplete as (code: string) => void)("123456");

    expect(state.verifyOtp).toHaveBeenCalledWith({ email: "", code: "123456" });
  });

  it("sends the typed email with the code and on resend", async () => {
    let inputOtp: CapturedProps = {};
    const buttons: CapturedProps[] = [];
    vi.doMock("@agentset/ui/input-otp", () => ({
      InputOTP: (props: CapturedProps) => {
        inputOtp = props;
        return null;
      },
      InputOTPGroup: () => null,
      InputOTPSlot: () => null,
    }));
    vi.doMock("@agentset/ui/button", () => ({
      Button: (props: CapturedProps) => {
        buttons.push(props);
        return null;
      },
    }));
    const state = otpState({ otpSent: true });

    const html = await renderLoginForm(state, "user@example.com");
    expect(html).toContain("We sent a 6-digit code to user@example.com");

    (inputOtp.onComplete as (code: string) => void)("123456");
    expect(state.verifyOtp).toHaveBeenLastCalledWith({
      email: "user@example.com",
      code: "123456",
    });

    const resend = buttons.find((props) => props.children === "Resend code");
    (resend?.onClick as () => void)();
    expect(state.sendOtp).toHaveBeenCalledWith("user@example.com");
  });

  it("handles a failed resend without an unhandled rejection", async () => {
    const buttons: CapturedProps[] = [];
    vi.doMock("@agentset/ui/button", () => ({
      Button: (props: CapturedProps) => {
        buttons.push(props);
        return null;
      },
    }));
    // a plain function: vi.fn attaches its own handlers to returned promises
    const sent: string[] = [];
    const sendOtp = (email: string) => {
      sent.push(email);
      return Promise.reject(new Error("Too many requests"));
    };
    const onUnhandled = vi.fn();
    process.on("unhandledRejection", onUnhandled);

    try {
      await renderLoginForm(otpState({ otpSent: true, sendOtp }));
      const resend = buttons.find((props) => props.children === "Resend code");
      (resend?.onClick as () => void)();
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(sent).toEqual([""]);
      expect(onUnhandled).not.toHaveBeenCalled();
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });
});
