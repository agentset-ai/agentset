/**
 * Loaded into the app server under test only (`NODE_OPTIONS=--import`, set
 * by e2e/scripts/serve.ts). Every TLS connection to a non-local host becomes
 * a plain TCP connection to the fakes server, which reads the original host
 * from the HTTP `Host` header. That covers global fetch, the `undici` package
 * (Turbopuffer), `https` (Stripe, AWS SDK) alike. DNS resolves `*.localhost`
 * and `*.e2e.test` to loopback (custom-domain self-fetches) and fails for
 * every other non-local name, so nothing reaches a real service.
 *
 * Plain Node (type stripping): no imports from the repo, erasable syntax only.
 */
import dns from "node:dns";
import net from "node:net";
import tls from "node:tls";

// eslint-disable-next-line no-restricted-properties, turbo/no-undeclared-env-vars -- standalone preload
const fakesUrl = process.env.E2E_FAKES_URL;
if (!fakesUrl) throw new Error("e2e preload: E2E_FAKES_URL is not set");
const FAKES = new URL(fakesUrl);

const normalize = (hostname: string) =>
  hostname
    .replace(/^\[|\]$/g, "")
    .replace(/\.$/, "")
    .toLowerCase();

const isLoopbackName = (host: string) =>
  host === "localhost" ||
  host === "127.0.0.1" ||
  host === "::1" ||
  host === "0.0.0.0";

const isTestName = (host: string) =>
  host.endsWith(".localhost") || host.endsWith(".e2e.test");

const isLocal = (hostname: string) => {
  const host = normalize(hostname);
  return isLoopbackName(host) || isTestName(host) || net.isIP(host) !== 0;
};

// ---------- DNS ----------
type LookupCallback = (
  err: NodeJS.ErrnoException | null,
  address?: string | dns.LookupAddress[],
  family?: number,
) => void;

const originalLookup = dns.lookup;
const lookup = function (
  this: unknown,
  hostname: string,
  options: unknown,
  callback?: LookupCallback,
) {
  const cb = (typeof options === "function" ? options : callback) as
    | LookupCallback
    | undefined;
  const all =
    typeof options === "object" &&
    options !== null &&
    (options as { all?: boolean }).all;
  const host = normalize(hostname);
  if (cb && isTestName(host)) {
    if (all) process.nextTick(cb, null, [{ address: "127.0.0.1", family: 4 }]);
    else process.nextTick(cb, null, "127.0.0.1", 4);
    return;
  }
  if (cb && !isLocal(host)) {
    const error: NodeJS.ErrnoException = new Error(
      `getaddrinfo ENOTFOUND ${hostname} (e2e: no network)`,
    );
    error.code = "ENOTFOUND";
    process.nextTick(cb, error);
    return;
  }
  return (originalLookup as (...args: unknown[]) => unknown).call(
    this,
    hostname,
    options,
    callback,
  );
};
(dns as { lookup: unknown }).lookup = lookup;

// ---------- TLS → fakes server ----------
const originalConnect = tls.connect;

const connect = function (this: unknown, ...args: unknown[]) {
  let options: tls.ConnectionOptions = {};
  if (typeof args[0] === "object" && args[0] !== null) {
    options = args[0] as tls.ConnectionOptions;
  } else if (typeof args[0] === "number" || typeof args[0] === "string") {
    const port = Number(args[0]);
    const host = typeof args[1] === "string" ? args[1] : undefined;
    const rest = args.find(
      (arg, i) => i > 0 && typeof arg === "object" && arg !== null,
    ) as tls.ConnectionOptions | undefined;
    options = { ...rest, port, host: host ?? rest?.host };
  }
  const host = options.servername ?? options.host ?? "localhost";
  if (isLocal(host)) {
    return (originalConnect as (...a: unknown[]) => tls.TLSSocket).apply(
      this,
      args,
    );
  }

  const callback = args.find((arg) => typeof arg === "function") as
    | (() => void)
    | undefined;
  const socket = net.connect({
    host: FAKES.hostname,
    port: Number(FAKES.port),
  }) as net.Socket & Record<string, unknown>;
  // enough of a TLSSocket for undici and the http client
  Object.assign(socket, {
    encrypted: true,
    authorized: true,
    authorizationError: null,
    alpnProtocol: false,
    servername: host,
    getPeerCertificate: () => ({}),
    getProtocol: () => "TLSv1.3",
    getCipher: () => ({ name: "e2e", standardName: "e2e", version: "TLSv1.3" }),
    getSession: () => undefined,
    isSessionReused: () => false,
    setSession: () => undefined,
  });
  socket.once("connect", () => {
    socket.emit("secureConnect");
    callback?.();
  });
  return socket;
};
(tls as { connect: unknown }).connect = connect;
