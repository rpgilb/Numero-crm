import { z } from "zod";
import { isIsoDate } from "@/lib/dates";
import { invalid } from "./errors";

export const uuid = z.uuid();
export const isoDate = z.string().refine(isIsoDate, "Must be a date in YYYY-MM-DD format");
export const name = z.string().trim().min(1, "Required").max(200);
export const longText = z.string().max(50_000);
export const minutes = z.number().int().min(1).max(1440);
export const nonNegMinutes = z.number().int().min(0).max(1_000_000);

export function parse<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  const r = schema.safeParse(input);
  if (!r.success) {
    const issues = r.error.issues.map((i) => ({ path: i.path.join("."), message: i.message }));
    const first = issues[0];
    throw invalid(first ? `${first.path ? first.path + ": " : ""}${first.message}` : "Invalid input", issues);
  }
  return r.data;
}
