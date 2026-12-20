"use client";

import { useState } from "react";
import { RegionBadge } from "@/components/region-badge";
import { useOtpAuth } from "@/hooks/use-auth";
import { AlertCircleIcon, ArrowLeftIcon } from "lucide-react";

import { Alert, AlertTitle } from "@agentset/ui/alert";
import { Button } from "@agentset/ui/button";
import { cn } from "@agentset/ui/cn";
import { Input } from "@agentset/ui/input";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@agentset/ui/input-otp";
import { Label } from "@agentset/ui/label";
import { Logo } from "@agentset/ui/logo";

// hosted pages sign in with an email code only
export function LoginForm({
  className,
  ...props
}: React.ComponentPropsWithoutRef<"div">) {
  const [email, setEmail] = useState("");
  const {
    otp,
    setOtp,
    otpSent,
    error,
    sendOtp,
    isSendingOtp,
    verifyOtp,
    isVerifyingOtp,
    reset,
  } = useOtpAuth();

  const sendCode = () => {
    // failures are shown through `error`
    sendOtp(email).catch(() => undefined);
  };

  const handleSendOtp = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    sendCode();
  };

  const handleOtpVerify = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    verifyOtp({ email, code: otp });
  };

  return (
    <>
      {error && (
        <Alert className="w-full max-w-md" variant="destructive">
          <AlertCircleIcon />
          <AlertTitle>{error}</AlertTitle>
        </Alert>
      )}

      <div
        className={cn(
          "w-full max-w-md rounded-xl bg-white shadow-md ring-1 ring-black/5",
          className,
        )}
        {...props}
      >
        {otpSent ? (
          <div className="p-7 sm:p-11">
            <div className="flex items-center gap-2">
              <Button
                variant="ghost"
                size="icon"
                className="size-8"
                onClick={reset}
                type="button"
                aria-label="Back to email"
              >
                <ArrowLeftIcon className="size-4" />
              </Button>
              <a href="/" target="_blank" title="Home">
                <Logo className="h-9 fill-black" />
              </a>
            </div>

            <form onSubmit={handleOtpVerify}>
              <h1 className="mt-8 text-base/6 font-medium">Enter your code</h1>
              <p className="mt-1 text-sm/5 text-gray-600">
                We sent a 6-digit code to {email}
              </p>

              <div className="mt-8 flex justify-center">
                <InputOTP
                  maxLength={6}
                  value={otp}
                  onChange={setOtp}
                  onComplete={(code: string) => verifyOtp({ email, code })}
                  autoFocus
                >
                  <InputOTPGroup>
                    <InputOTPSlot index={0} />
                    <InputOTPSlot index={1} />
                    <InputOTPSlot index={2} />
                    <InputOTPSlot index={3} />
                    <InputOTPSlot index={4} />
                    <InputOTPSlot index={5} />
                  </InputOTPGroup>
                </InputOTP>
              </div>

              <div className="mt-8">
                <Button
                  type="submit"
                  className="w-full"
                  isLoading={isVerifyingOtp}
                  disabled={otp.length !== 6 || isVerifyingOtp}
                >
                  Verify code
                </Button>
              </div>

              <div className="mt-4 text-center">
                <Button
                  variant="link"
                  type="button"
                  onClick={sendCode}
                  isLoading={isSendingOtp}
                  className="text-sm text-gray-600"
                >
                  Resend code
                </Button>
              </div>
            </form>
          </div>
        ) : (
          <div className="p-7 sm:p-11">
            <form onSubmit={handleSendOtp}>
              <div className="flex items-start">
                <a href="/" target="_blank" title="Home">
                  <Logo className="h-9 fill-black" />
                </a>
                <RegionBadge className="ml-2 self-center" />
              </div>
              <h1 className="mt-8 text-base/6 font-medium">Welcome back!</h1>
              <p className="mt-1 text-sm/5 text-gray-600">
                Sign in to your account to continue.
              </p>

              <div className="mt-8 space-y-3">
                <Label className="text-sm/5 font-medium" htmlFor="email">
                  Email
                </Label>
                <Input
                  id="email"
                  type="email"
                  placeholder="m@example.com"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>

              <div className="mt-8">
                <Button
                  type="submit"
                  className="w-full"
                  isLoading={isSendingOtp}
                >
                  Send login code
                </Button>
              </div>
            </form>
          </div>
        )}
      </div>
    </>
  );
}
