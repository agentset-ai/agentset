/**
 * The `?r=` return path after sign-in as a path on `origin`, else `/`:
 * kept only when the browser resolves it to a path on this origin that
 * starts with a single slash.
 */
export const returnPath = (value: string | null, origin: string) => {
  if (!value?.startsWith("/")) return "/";
  try {
    const url = new URL(value, origin);
    if (url.origin !== origin || url.pathname.startsWith("//")) return "/";
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return "/";
  }
};
