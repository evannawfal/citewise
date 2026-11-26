// Wall-clock reading of an instant in a timezone: minutes since midnight and
// weekday (0 = Sunday).
const WD: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export function localParts(at: Date, tz: string) {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "2-digit", minute: "2-digit", weekday: "short", hour12: false }).formatToParts(at);
  } catch {
    parts = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", hour: "2-digit", minute: "2-digit", weekday: "short", hour12: false }).formatToParts(at);
  }
  const h = Number(parts.find((p) => p.type === "hour")?.value ?? 0) % 24;
  const m = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
  return { minutes: h * 60 + m, weekday: WD[parts.find((p) => p.type === "weekday")?.value ?? "Mon"] ?? 1 };
}

export const hhmm = (s: string) => {
  const [h, m] = s.split(":").map(Number);
  return (h % 24) * 60 + (m || 0);
};

export function inWindow(at: Date, tz: string, start: string, end: string, days: number[]) {
  const { minutes, weekday } = localParts(at, tz);
  return days.includes(weekday) && minutes >= hhmm(start) && minutes < hhmm(end);
}

// The next instant at or after `from` on a 5-minute grid that is inside the
// window, searching up to `maxDays` ahead.
export function nextInWindow(from: Date, check: (d: Date) => boolean, maxDays = 14) {
  const step = 5 * 60_000;
  let t = Math.ceil(from.getTime() / step) * step;
  const limit = from.getTime() + maxDays * 86_400_000;
  while (t < limit) {
    const d = new Date(t);
    if (check(d)) return d;
    t += step;
  }
  return null;
}
