import { and, eq } from "drizzle-orm";
import type { Tx } from "@/db";
import { customFieldDefs } from "@/db/schema";
import { isIsoDate } from "@/lib/dates";
import { invalid } from "../errors";

export type FieldValues = Record<string, string | number | boolean | null>;

/**
 * Validates custom field values against the active definitions for an entity.
 * Unknown keys are rejected so typos never silently create data.
 * `existing` is merged first, so partial updates keep other values.
 */
export async function validateFields(
  tx: Tx,
  entity: "project" | "task",
  incoming: unknown,
  existing: FieldValues = {},
): Promise<FieldValues> {
  if (incoming === undefined) return existing;
  if (incoming === null || typeof incoming !== "object" || Array.isArray(incoming)) throw invalid("fields must be an object");
  const defs = await tx
    .select()
    .from(customFieldDefs)
    .where(and(eq(customFieldDefs.entity, entity), eq(customFieldDefs.active, true)));
  const byKey = new Map(defs.map((d) => [d.key, d]));
  const merged: FieldValues = { ...existing };
  for (const [key, raw] of Object.entries(incoming as Record<string, unknown>)) {
    const def = byKey.get(key);
    if (!def) throw invalid(`Unknown ${entity} field "${key}"`);
    if (raw === null || raw === "") {
      merged[key] = null;
      continue;
    }
    switch (def.type) {
      case "text":
        if (typeof raw !== "string" || raw.length > 5000) throw invalid(`${def.label} must be text`);
        merged[key] = raw;
        break;
      case "number": {
        const n = typeof raw === "string" ? Number(raw) : raw;
        if (typeof n !== "number" || !Number.isFinite(n)) throw invalid(`${def.label} must be a number`);
        merged[key] = n;
        break;
      }
      case "date":
        if (typeof raw !== "string" || !isIsoDate(raw)) throw invalid(`${def.label} must be a date (YYYY-MM-DD)`);
        merged[key] = raw;
        break;
      case "select":
        if (typeof raw !== "string" || !def.options.includes(raw))
          throw invalid(`${def.label} must be one of: ${def.options.join(", ")}`);
        merged[key] = raw;
        break;
      case "url": {
        let ok = false;
        try {
          const u = new URL(String(raw));
          ok = u.protocol === "https:" || u.protocol === "http:";
        } catch {}
        if (!ok) throw invalid(`${def.label} must be a web address`);
        merged[key] = String(raw);
        break;
      }
      case "boolean":
        if (typeof raw === "boolean") merged[key] = raw;
        else if (raw === "true" || raw === "on") merged[key] = true;
        else if (raw === "false") merged[key] = false;
        else throw invalid(`${def.label} must be yes or no`);
        break;
    }
  }
  for (const def of defs) {
    if (def.required && (merged[def.key] === undefined || merged[def.key] === null)) {
      throw invalid(`${def.label} is required`);
    }
  }
  return merged;
}
