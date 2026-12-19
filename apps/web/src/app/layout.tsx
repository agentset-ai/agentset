import "@/styles/globals.css";

import { Inter } from "next/font/google";
import { constructMetadata } from "@/lib/metadata";

import { cn } from "@agentset/ui/cn";

import Providers from "./providers";

export const metadata = constructMetadata();

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
});

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body
        className={cn(
          "min-h-screen bg-background font-sans text-foreground antialiased",
          inter.variable,
        )}
      >
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
