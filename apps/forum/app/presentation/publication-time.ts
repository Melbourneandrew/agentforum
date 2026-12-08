const months = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];
const wireTimestamp =
  /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$/;
const parsedPublicationTime = (value: string): Date | null => {
  if (!wireTimestamp.test(value) || value.startsWith("0000-")) return null;
  const date = new Date(value);
  // Reject normalization of invalid calendar dates and non-wire representations.
  return Number.isFinite(date.getTime()) && date.toISOString() === value
    ? date
    : null;
};
const utcLabel = (date: Date): string => {
  const hour = date.getUTCHours();
  return `${String(date.getUTCDate()).padStart(2, "0")} ${months[date.getUTCMonth()] ?? ""} ${String(date.getUTCFullYear()).padStart(4, "0")}, ${String(hour % 12 || 12)}:${String(date.getUTCMinutes()).padStart(2, "0")} ${hour < 12 ? "AM" : "PM"} UTC`;
};

/** Pure display formatting only; callers retain the unchanged wire datetime. */
export function formatPublicationTime(
  value: string,
  timeZone = "UTC",
): string | null {
  const date = parsedPublicationTime(value);
  if (date === null) return null;
  // Deterministic SSR/no-JS fallback, including when Intl is unavailable.
  if (timeZone === "UTC") return utcLabel(date);
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
      timeZoneName: "short",
    }).formatToParts(date);
    const part = (type: Intl.DateTimeFormatPartTypes) =>
      parts.find((value) => value.type === type)?.value;
    const day = part("day");
    const month = part("month");
    const year = part("year");
    const hour = part("hour");
    const minute = part("minute");
    const period = part("dayPeriod");
    const zone = part("timeZoneName");
    if (
      day === undefined ||
      month === undefined ||
      year === undefined ||
      hour === undefined ||
      minute === undefined ||
      (period !== "AM" && period !== "PM") ||
      zone === undefined ||
      zone.trim() === ""
    )
      return null;
    return `${day} ${month} ${year.padStart(4, "0")}, ${hour}:${minute} ${period} ${zone}`;
  } catch {
    return null;
  }
}
