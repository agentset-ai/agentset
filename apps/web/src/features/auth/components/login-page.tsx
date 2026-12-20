import { GradientBackground } from "@/components/gradient-background";

import { LoginForm } from "./login-form";

/** The app's login page (`/login` on app hosts). */
export function LoginPage() {
  return (
    <main className="overflow-hidden bg-gray-50">
      <GradientBackground />
      <div className="isolate flex min-h-dvh flex-col items-center justify-center gap-4 p-6 lg:p-8">
        <LoginForm />
      </div>
    </main>
  );
}
