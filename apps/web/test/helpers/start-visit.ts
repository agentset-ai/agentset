/**
 * A page load on the Start server, in process, with the server's own steps
 * and Start's cookie helpers (each call imports the server modules: set the
 * mocks up first):
 * 1. the request middleware (src/start.ts): the trailing-slash 308, then
 *    the app host's entry rules A1–A3 (lib/start/app-entry.server.ts);
 * 2. the host rewrite (lib/host-rewrite.ts) to the internal path;
 * 3. on a hosting (`/_hosting/<site>/*`), what its routes do with
 *    `loadHostingPage` (lib/start/hosting.server.ts): an unknown hosting is
 *    a 404; without a usable session the page redirects to the login (the
 *    app's `/login?r=` in path mode, the domain's `/login`), whose page
 *    sends anyone else home; not-allowed renders in place
 *    (routes/[_]hosting/$site/route.tsx and login.tsx; the e2e host matrix
 *    replays the same rows over HTTP).
 *
 * The answer: status, Location, Set-Cookie and the page that rendered.
 */
import { inStartRequest } from "./start-request";

export interface Visit {
  status: number;
  location: string | null;
  setCookies: string[];
  /** `app:<path>`, `hosting:<page>` or `not-found`; null on a redirect */
  page: string | null;
}

type Answer = Omit<Visit, "setCookies">;

const redirectTo = (location: string, status = 307): Answer => ({
  status,
  location,
  page: null,
});

const rendered = (page: string, status = 200): Answer => ({
  status,
  location: null,
  page,
});

export const visit = async (
  url: string,
  headers: Record<string, string> = {},
): Promise<Visit> => {
  const { host } = new URL(url);
  const request = new Request(url, { headers: { host, ...headers } });

  const { trailingSlashRedirect } = await import("@/lib/start/request");
  const slash = trailingSlashRedirect(request.url);
  if (slash) {
    return {
      ...redirectTo(slash.headers.get("location")!, slash.status),
      setCookies: [],
    };
  }

  const { appEntryResponse } = await import("@/lib/start/app-entry.server");
  const { hostRewrite } = await import("@/lib/host-rewrite");
  const { loadHostingPage } = await import("@/lib/start/hosting.server");
  const { HOSTING_PREFIX } = await import("@/lib/constants");

  const { result, setCookies } = await inStartRequest(
    request,
    async (): Promise<Answer> => {
      const entry = await appEntryResponse(request);
      if (entry) {
        return redirectTo(entry.headers.get("location")!, entry.status);
      }

      const internal = new URL(request.url);
      const { pathname } = hostRewrite.input({ url: internal }) ?? internal;
      const hosting = /^\/_hosting\/([^/]+)(\/.*)?$/.exec(pathname);
      if (!hosting) return rendered(`app:${pathname}`);

      const site = hosting[1]!;
      const isLogin = hosting[2] === "/login";
      const pathMode = site.startsWith("s.");
      const page = await loadHostingPage(site);

      if (page.status === "not-found") return rendered("not-found", 404);
      if (page.status === "login") {
        if (isLogin) return rendered("hosting:login");
        return redirectTo(
          pathMode
            ? `/login?r=${encodeURIComponent(`${HOSTING_PREFIX}${page.slug}`)}`
            : "/login",
        );
      }
      if (isLogin) {
        return redirectTo(pathMode ? `${HOSTING_PREFIX}${site.slice(2)}` : "/");
      }
      return rendered(
        page.status === "not-allowed" ? "hosting:not-allowed" : "hosting:page",
      );
    },
  );

  return { ...result, setCookies };
};

/**
 * A browser: follows redirects, keeps cookies (a deleted one is dropped),
 * stops on any other answer.
 */
export const browse = async (
  start: string,
  cookies: Record<string, string>,
) => {
  const jar = { ...cookies };
  const hops: string[] = [];
  let url = start;

  for (let i = 0; i < 10; i++) {
    const { pathname, search } = new URL(url);
    hops.push(pathname + search);
    const cookie = Object.entries(jar)
      .map(([name, value]) => `${name}=${value}`)
      .join("; ");
    const res = await visit(url, cookie ? { cookie } : {});

    for (const setCookie of res.setCookies) {
      const [pair = "", ...attributes] = setCookie.split(";");
      const name = pair.slice(0, pair.indexOf("="));
      const value = pair.slice(pair.indexOf("=") + 1);
      const deleted =
        value === "" || attributes.some((a) => /^\s*max-age=0\s*$/i.test(a));
      if (deleted) delete jar[name];
      else jar[name] = value;
    }

    if (res.status < 300 || res.status >= 400 || !res.location) {
      return { hops, jar, res };
    }
    url = new URL(res.location, url).toString();
  }
  throw new Error(`redirect loop: ${hops.join(" -> ")}`);
};
