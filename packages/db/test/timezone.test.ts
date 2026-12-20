import { afterEach, describe, expect, it, vi } from "vitest";

import { checkRuntimeTimezone, getRuntimeTimezone } from "../src/timezone";

const logger = () => ({ info: vi.fn(), warn: vi.fn() });

// getTimezoneOffset is what a TZ change moves; stubbing it covers every
// zone without restarting the process (the CI matrix covers the real ones)
const stubOffsets = (offsetFor: (date: Date) => number) =>
  vi.spyOn(Date.prototype, "getTimezoneOffset").mockImplementation(function (
    this: Date,
  ) {
    return offsetFor(this);
  });

afterEach(() => {
  vi.restoreAllMocks();
});

describe("getRuntimeTimezone", () => {
  it("is UTC when every offset is 0", () => {
    stubOffsets(() => 0);
    expect(getRuntimeTimezone()).toMatchObject({ utc: true, offsetMinutes: 0 });
  });

  it("is not UTC east or west of Greenwich", () => {
    stubOffsets(() => -120);
    expect(getRuntimeTimezone()).toMatchObject({
      utc: false,
      offsetMinutes: 120,
    });
    stubOffsets(() => 300);
    expect(getRuntimeTimezone().offsetMinutes).toBe(-300);
  });

  it("catches a DST zone in the months it sits at offset 0", () => {
    // Europe/London: 0 in winter, -60 in summer; checked in January
    stubOffsets((date) =>
      date.getUTCMonth() >= 3 && date.getUTCMonth() < 10 ? -60 : 0,
    );
    const tz = getRuntimeTimezone(new Date(Date.UTC(2026, 0, 15)));
    expect(tz).toMatchObject({ utc: false, offsetMinutes: 0 });
  });

  it("names the zone from Intl", () => {
    expect(getRuntimeTimezone().zone).toBe(
      Intl.DateTimeFormat().resolvedOptions().timeZone,
    );
  });

  it("matches the real process zone", () => {
    const tz = getRuntimeTimezone();
    expect(tz.utc).toBe(
      new Date(Date.UTC(2026, 0, 1)).getTimezoneOffset() === 0 &&
        new Date(Date.UTC(2026, 6, 1)).getTimezoneOffset() === 0,
    );
  });
});

describe("checkRuntimeTimezone", () => {
  it("logs info once per entry in UTC", () => {
    stubOffsets(() => 0);
    const log = logger();
    checkRuntimeTimezone("test-utc", log);
    checkRuntimeTimezone("test-utc", log);
    expect(log.info).toHaveBeenCalledTimes(1);
    expect(log.info.mock.calls[0]![0]).toMatch(
      /^\[tz\] test-utc: zone=\S+ offset=0 utc=true$/,
    );
    expect(log.warn).not.toHaveBeenCalled();
  });

  it("warns, and never throws, outside UTC", () => {
    stubOffsets(() => -180);
    const log = logger();
    expect(checkRuntimeTimezone("test-cairo", log).utc).toBe(false);
    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(log.warn.mock.calls[0]![0]).toMatch(
      /^\[tz\] test-cairo: zone=\S+ offset=180 utc=false \(expected UTC/,
    );
    expect(log.info).not.toHaveBeenCalled();
  });
});
