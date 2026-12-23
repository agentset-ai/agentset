/**
 * Runs server code inside a Start request scope, as the Start server does
 * for every request: `getRequestHeaders()` reads the given request and
 * `setCookie()` serializes into the response state, read back here as the
 * `Set-Cookie` values Start would send. No mocks of Start itself.
 */
import {
  createServerEntry,
  getResponseHeaders,
} from "@tanstack/react-start/server";

export interface InRequest<T> {
  result: T;
  /** the response's `Set-Cookie` values */
  setCookies: string[];
}

export const inStartRequest = async <T>(
  request: Request,
  run: () => Promise<T>,
): Promise<InRequest<T>> => {
  let outcome: InRequest<T> | undefined;
  let failure: { error: unknown } | undefined;
  const entry = createServerEntry({
    fetch: async () => {
      try {
        const result = await run();
        outcome = { result, setCookies: getResponseHeaders().getSetCookie() };
      } catch (error) {
        failure = { error };
      }
      return new Response(null);
    },
  });
  await entry.fetch(request);
  if (failure) throw failure.error;
  if (!outcome) throw new Error("the request scope did not run");
  return outcome;
};

/** Set-Cookie values that delete a cookie, by cookie name. */
export const deletedCookies = (setCookies: string[]) =>
  Object.fromEntries(
    setCookies
      .filter((value) => /max-age=0/i.test(value))
      .map((value) => [value.split("=")[0]!, value]),
  );
