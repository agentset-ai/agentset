import type { authClient } from "./auth-client";
import type { createAuthModule } from "./auth-core";

export type Session = ReturnType<
  typeof createAuthModule
>["auth"]["$Infer"]["Session"];
export type Invitation = typeof authClient.$Infer.Invitation;

export type Role = Invitation["role"];
