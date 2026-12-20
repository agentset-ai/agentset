/**
 * Navigation start events. Every adapter's `useRouter` emits one before it
 * navigates; the progress bar (progress.tsx) listens. Framework-free.
 */
import type { NavigationStart } from "./types";

type Listener = (event: NavigationStart) => void;

const listeners = new Set<Listener>();

export const onNavigationStart = (listener: Listener) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const emitNavigationStart = (event: NavigationStart) => {
  for (const listener of listeners) listener(event);
};
