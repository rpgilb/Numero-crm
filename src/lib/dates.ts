import { addDays, addMonths, differenceInCalendarDays, parseISO, format, startOfWeek } from "date-fns";

export const APP_TZ = process.env.APP_TIMEZONE || "Pacific/Auckland";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function isIsoDate(s: string): boolean {
  if (!ISO_DATE.test(s)) return false;
  const d = parseISO(s);
  return !Number.isNaN(d.getTime()) && format(d, "yyyy-MM-dd") === s;
}

/** Today's date in the agency's timezone, as YYYY-MM-DD. */
export function today(now: Date = new Date(), tz: string = APP_TZ): string {
  return dateInTz(now, tz);
}

export function dateInTz(instant: Date, tz: string = APP_TZ): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(instant);
  return parts; // en-CA formats as YYYY-MM-DD
}

export const plusDays = (iso: string, n: number) => format(addDays(parseISO(iso), n), "yyyy-MM-dd");
export const plusMonths = (iso: string, n: number) => format(addMonths(parseISO(iso), n), "yyyy-MM-dd");
export const daysBetween = (a: string, b: string) => differenceInCalendarDays(parseISO(b), parseISO(a));
export const weekStart = (iso: string) => format(startOfWeek(parseISO(iso), { weekStartsOn: 1 }), "yyyy-MM-dd");

export function formatMinutes(min: number): string {
  const sign = min < 0 ? "-" : "";
  const m = Math.abs(Math.round(min));
  return `${sign}${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;
}

/** Accepts "1:30", "1h30m", "1.5", "90m", "45" (minutes if no unit and > 12, else hours). */
export function parseDuration(input: string): number | null {
  const s = input.trim().toLowerCase();
  if (!s) return null;
  let m: RegExpMatchArray | null;
  if ((m = s.match(/^(\d{1,2}):([0-5]\d)$/))) return Number(m[1]) * 60 + Number(m[2]);
  if ((m = s.match(/^(?:(\d+(?:\.\d+)?)\s*h)?\s*(?:(\d+)\s*m)?$/)) && (m[1] || m[2]))
    return Math.round(Number(m[1] ?? 0) * 60) + Number(m[2] ?? 0);
  if ((m = s.match(/^\d+(?:\.\d+)?$/))) {
    const n = Number(s);
    return n <= 12 ? Math.round(n * 60) : Math.round(n);
  }
  return null;
}

export function formatMoney(cents: number): string {
  return new Intl.NumberFormat("en-NZ", { style: "currency", currency: "NZD" }).format(cents / 100);
}
