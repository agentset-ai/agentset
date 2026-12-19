/**
 * One G-authz row per procedure of the app router (src/router): who may
 * call it and with which input. authz.test.ts fails for a procedure
 * without a row, a row without a procedure, and a row whose minRole or
 * scope differs from the procedure's.
 *
 * Empty until the public procedures land (L2-06/L2-07: rows P1–P25).
 */
import type { Rows } from "./matrix";

export const rows: Rows = {};
