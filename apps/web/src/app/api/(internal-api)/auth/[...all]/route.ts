import { handleAuthRequest } from "@/lib/auth";

/** better-auth on every host; Start serves the same at src/routes/api/auth/$.ts. */
export const GET = handleAuthRequest;
export const POST = handleAuthRequest;
