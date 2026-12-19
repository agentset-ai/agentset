import { vi } from "vitest";

/** `@/env.server` extends `@/env.client`; a test mocks both with one object. */
export const mockWebEnv = (factory: () => object) => {
  vi.doMock("@/env.client", factory);
  vi.doMock("@/env.server", factory);
};
