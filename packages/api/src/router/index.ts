import { publicRouter } from "./public";

/** Every procedure: the RPC surface and what G-authz enumerates (L2-11 adds `internal`). */
export const router = {
  public: publicRouter,
};
