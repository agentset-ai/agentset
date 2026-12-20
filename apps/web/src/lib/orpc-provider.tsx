"use client";

import { createContext, useContext } from "react";

import type { ORPCUtils } from "./orpc";
import { orpc } from "./orpc";

const ORPCContext = createContext<ORPCUtils | null>(null);

/**
 * The oRPC query utils for the tree, beside the tRPC provider and on its
 * QueryClient (L2-11). Dashboard hooks reach them with `useORPC()`; tests
 * and SSR can pass their own.
 */
export function ORPCProvider({
  children,
  utils = orpc,
}: {
  children: React.ReactNode;
  utils?: ORPCUtils;
}) {
  return <ORPCContext.Provider value={utils}>{children}</ORPCContext.Provider>;
}

export const useORPC = () => {
  const utils = useContext(ORPCContext);
  if (!utils) throw new Error("useORPC() needs an <ORPCProvider>");
  return utils;
};
