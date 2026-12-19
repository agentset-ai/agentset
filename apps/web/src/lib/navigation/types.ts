/**
 * The navigation contract UI code is written against. `@/lib/navigation`
 * (index.ts) implements it on Next; the TanStack Start implementation
 * (`tanstack.ts`, P3) implements the same names so features and components
 * never import a router directly. Framework-free: no `next/*` or
 * `@tanstack/*` imports here.
 *
 * TanStack notes for P3:
 * - `Link` renders internal paths only; external hrefs (`https:`, `mailto:`)
 *   need a plain `<a>` there.
 * - `useParams` is non-strict (`useParams({ strict: false })`): every param
 *   of the current match, read from layouts and shared hooks.
 * - `useSelectedLayoutSegment` is the first path segment below the route
 *   that renders the caller (`useChildMatches()`), or null on its index.
 * - `redirect` / `notFound` throw the router's own redirect / not-found.
 */
import type { AnchorHTMLAttributes, ReactNode, Ref } from "react";

export interface LinkProps extends Omit<
  AnchorHTMLAttributes<HTMLAnchorElement>,
  "href"
> {
  href: string;
  /** Next: null = automatic prefetch; TanStack: maps to `preload`. */
  prefetch?: boolean | null;
  replace?: boolean;
  scroll?: boolean;
  ref?: Ref<HTMLAnchorElement>;
  children?: ReactNode;
}

export interface NavigateOptions {
  scroll?: boolean;
}

export interface Router {
  push: (href: string, options?: NavigateOptions) => void;
  replace: (href: string, options?: NavigateOptions) => void;
  prefetch: (href: string) => void;
  back: () => void;
  forward: () => void;
  refresh: () => void;
}

export type ReadonlySearchParams = Pick<
  URLSearchParams,
  | "entries"
  | "forEach"
  | "get"
  | "getAll"
  | "has"
  | "keys"
  | "size"
  | "toString"
  | "values"
  | typeof Symbol.iterator
>;

export type Params = Record<string, string | string[]>;

export interface NavigationAdapter {
  Link: (props: LinkProps) => ReactNode;
  useRouter: () => Router;
  usePathname: () => string;
  useSearchParams: () => ReadonlySearchParams;
  useParams: <T extends Params = Params>() => T;
  useSelectedLayoutSegment: () => string | null;
  /**
   * On Next, index.ts is a "use client" module: through `@/lib/navigation`
   * these two work in client components only. Server code (src/app route
   * files) imports them from next/navigation.
   */
  redirect: (href: string) => never;
  notFound: () => never;
}

/** What a router-driven navigation reports before it starts. */
export interface NavigationStart {
  kind: "push" | "replace" | "back" | "forward" | "refresh";
  /** Target of push / replace, as passed by the caller. */
  href?: string;
}
