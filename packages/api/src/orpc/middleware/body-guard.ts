import { legacyBodyGuard } from "../legacy/raw-body";
import { metaOf, mw } from "./meta";

/** 400 invalid JSON / root 422 after the checks legacy runs first (see legacyBodyGuard). */
export const bodyGuardMiddleware = mw().middleware(
  async ({ next, procedure }, input) => {
    await legacyBodyGuard(metaOf(procedure).legacy, input);
    return next();
  },
);
