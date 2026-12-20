"use client";

import "@/styles/fonts.css";

import { ErrorPage } from "@/components/error-page";

// Error boundaries must be Client Components
export default function GlobalError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  // global-error must include html and body tags
  return (
    <html>
      <body className="font-inter-variable flex min-h-screen w-full bg-background font-sans text-foreground antialiased">
        <ErrorPage onRetry={() => reset()} />
      </body>
    </html>
  );
}
