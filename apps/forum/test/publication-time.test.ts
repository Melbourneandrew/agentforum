import { afterEach, describe, expect, it, vi } from "vitest";
import { formatPublicationTime } from "../app/presentation/publication-time";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
describe("pure public publication/activity time formatting", () => {
  it.each([
    ["2026-12-08T19:07:06.123Z", "08 Dec 2026, 7:07 PM UTC"],
    ["2026-12-08T00:00:59.999Z", "08 Dec 2026, 12:00 AM UTC"],
    ["2026-12-08T12:00:00.000Z", "08 Dec 2026, 12:00 PM UTC"],
    ["0001-01-01T00:01:00.000Z", "01 Jan 0001, 12:01 AM UTC"],
    ["2024-02-29T23:59:59.999Z", "29 Feb 2024, 11:59 PM UTC"],
  ])(
    "formats %s as a readable calendar date and 12-hour minute-only UTC fallback",
    (wire, expected) => {
      expect(formatPublicationTime(wire)).toBe(expected);
    },
  );
  it.each([
    ["2026-03-08T06:59:00.000Z", "08 Mar 2026, 1:59 AM EST"],
    ["2026-03-08T07:01:00.000Z", "08 Mar 2026, 3:01 AM EDT"],
    ["2026-11-01T05:30:00.000Z", "01 Nov 2026, 1:30 AM EDT"],
    ["2026-11-01T06:30:00.000Z", "01 Nov 2026, 1:30 AM EST"],
  ])(
    "uses the zone applicable at publication, including DST boundaries for %s",
    (wire, expected) => {
      expect(formatPublicationTime(wire, "America/New_York")).toBe(expected);
    },
  );
  it("handles fractional-hour zones and local calendar rollover without seconds or geolocation", () => {
    expect(
      formatPublicationTime("2026-12-08T19:07:06.123Z", "Asia/Kolkata"),
    ).toMatch(/^09 Dec 2026, 12:37 AM (?:GMT\+5:30|IST)$/);
    expect(
      formatPublicationTime("2026-06-08T19:07:06.123Z", "Australia/Sydney"),
    ).toMatch(/^09 Jun 2026, 5:07 AM (?:GMT\+10|AEST)$/);
  });
  it.each([
    "",
    "not a date",
    "2026-02-29T12:00:00.000Z",
    "2026-12-08T24:00:00.000Z",
    "0000-01-01T00:00:00.000Z",
    "2026-12-08T19:07:06Z",
    "2026-12-08T19:07:06.123+00:00",
    " 2026-12-08T19:07:06.123Z",
    "2026-12-08T19:07:06.123z",
  ])("rejects unexpected wire input without normalizing it: %s", (wire) => {
    expect(formatPublicationTime(wire)).toBeNull();
  });
  it("returns no enhancement for unsupported zones and incomplete Intl output", () => {
    expect(
      formatPublicationTime("2026-12-08T19:07:06.123Z", "unavailable/zone"),
    ).toBeNull();
    vi.spyOn(Intl.DateTimeFormat.prototype, "formatToParts").mockReturnValue(
      [],
    );
    expect(
      formatPublicationTime("2026-12-08T19:07:06.123Z", "America/New_York"),
    ).toBeNull();
  });
  it("retains a fully readable UTC fallback even without Intl", () => {
    vi.stubGlobal("Intl", undefined);
    expect(formatPublicationTime("2026-12-08T19:07:06.123Z")).toBe(
      "08 Dec 2026, 7:07 PM UTC",
    );
    expect(
      formatPublicationTime("2026-12-08T19:07:06.123Z", "America/New_York"),
    ).toBeNull();
  });
});
