/**
 * GR11 / R7: servers and tasks must run in UTC. `db.execute` results and
 * any `timestamp without time zone` value parse in the process zone, so a
 * non-UTC runtime shifts them silently.
 *
 * Offset based (January, July and now, so DST zones are caught all year),
 * never a `process.env.TZ` string compare: AWS Lambda sets `TZ=:UTC`.
 *
 * Call at server or task entry only, never at module load (the Africa/Cairo
 * CI lane imports everything). Log-only until prod logs show UTC in both
 * regions; then jobs (kept log-only by L4-06 until that is confirmed) and
 * web (L4-09) make it throw.
 */

export interface RuntimeTimezone {
  utc: boolean;
  /** IANA name from Intl, "unknown" if the runtime has none */
  zone: string;
  /** minutes ahead of UTC now (Cairo in summer: 180) */
  offsetMinutes: number;
}

export function getRuntimeTimezone(now: Date = new Date()): RuntimeTimezone {
  const year = now.getUTCFullYear();
  const offsets = [
    new Date(Date.UTC(year, 0, 1)),
    new Date(Date.UTC(year, 6, 1)),
    now,
  ].map((date) => date.getTimezoneOffset());
  // not `-offset`: that is -0 in UTC
  const offsetMinutes = 0 - now.getTimezoneOffset();
  return {
    utc: offsets.every((offset) => offset === 0),
    zone: Intl.DateTimeFormat().resolvedOptions().timeZone || "unknown",
    offsetMinutes,
  };
}

interface TimezoneLogger {
  info: (message: string) => void;
  warn: (message: string) => void;
}

const logged = new Set<string>();

/**
 * Logs the runtime zone once per process and entry (`web`, `jobs`): info in
 * UTC, warn otherwise. Never throws (yet).
 */
export function checkRuntimeTimezone(
  entry: string,
  logger: TimezoneLogger = console,
): RuntimeTimezone {
  const tz = getRuntimeTimezone();
  if (!logged.has(entry)) {
    logged.add(entry);
    const line = `[tz] ${entry}: zone=${tz.zone} offset=${tz.offsetMinutes} utc=${tz.utc}`;
    if (tz.utc) logger.info(line);
    else logger.warn(`${line} (expected UTC, see GR11)`);
  }
  return tz;
}
