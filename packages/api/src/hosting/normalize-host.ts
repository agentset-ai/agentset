/**
 * The host a request is routed by: lowercased first, then one leading `www.`
 * stripped (R:SS §5.3a), so `WWW.Docs.acme.com` and `docs.acme.com` resolve
 * the same hosting. The port is kept: local and e2e hosts carry it, and so do
 * their app hostnames and `Domain.slug` values. A trailing dot is kept too:
 * `docs.acme.com.` matches no `Domain.slug`, as before.
 *
 * Routing only. Session host binding keeps its own exact-host rule
 * (apps/web/src/lib/session-host.ts).
 */
export const normalizeHost = (host: string) =>
  host
    .trim()
    .toLowerCase()
    .replace(/^www\./, "");
