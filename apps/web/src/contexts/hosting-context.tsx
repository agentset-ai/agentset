"use client";

import { createContext, use } from "react";

import type { Hosting } from "@agentset/db/types";

// the hosting fields read by client components on hosted pages
export type PublicHosting = Pick<
  Hosting,
  | "namespaceId"
  | "title"
  | "logo"
  | "welcomeMessage"
  | "searchEnabled"
  | "citationMetadataPath"
> & { exampleQuestions: string[]; exampleSearchQueries: string[] };

export const HostingContext = createContext<PublicHosting | null>(null);

export function HostingProvider({
  children,
  hosting,
}: {
  children: React.ReactNode;
  hosting: PublicHosting;
}) {
  return (
    <HostingContext.Provider value={hosting}>
      {children}
    </HostingContext.Provider>
  );
}

export function useHosting() {
  const hosting = use(HostingContext);
  if (!hosting) throw new Error("Hosting not found");
  return hosting;
}

export function useIsHosting() {
  const hosting = use(HostingContext);
  return !!hosting;
}
