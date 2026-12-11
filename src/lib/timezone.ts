export const SERVER_TIMEZONE = process.env.SERVER_TIMEZONE || "Europe/Berlin";

export function getStartOfDay(
  date: Date = new Date(),
  timezone: string = SERVER_TIMEZONE,
): Date {
  // Use UTC if no timezone is set to ensure consistency
  const tz = timezone || "UTC";

  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
    hour12: false,
  });

  const parts = formatter.formatToParts(date);
  const get = (type: string) =>
    parts.find((p) => p.type === type)?.value || "0";

  const year = parseInt(get("year"));
  const month = parseInt(get("month")) - 1;
  const day = parseInt(get("day"));

  // Return the date in local server time but representing the start of the day in target timezone
  return new Date(year, month, day, 0, 0, 0, 0);
}

export function getStartOfWeek(
  date: Date = new Date(),
  timezone: string = SERVER_TIMEZONE,
): Date {
  const startOfDay = getStartOfDay(date, timezone);
  const day = startOfDay.getDay(); // 0 (Sun) to 6 (Sat)

  // Move to Monday
  const diff = startOfDay.getDate() - day + (day === 0 ? -6 : 1);
  startOfDay.setDate(diff);

  return startOfDay;
}

export function isToday(date: Date): boolean {
  const today = getStartOfDay();
  const checkDate = getStartOfDay(date);
  return today.getTime() === checkDate.getTime();
}

export function isThisWeek(date: Date): boolean {
  const weekStart = getStartOfWeek();
  return date >= weekStart;
}
