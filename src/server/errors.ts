export type ErrorCode = "VALIDATION" | "NOT_FOUND" | "FORBIDDEN" | "UNAUTHENTICATED" | "CONFLICT" | "LOCKED" | "RATE_LIMITED";

export class AppError extends Error {
  constructor(
    public readonly code: ErrorCode,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = "AppError";
  }
}

export const httpStatus: Record<ErrorCode, number> = {
  VALIDATION: 400,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  LOCKED: 423,
  RATE_LIMITED: 429,
};

export const notFound = (what: string) => new AppError("NOT_FOUND", `${what} not found`);
export const invalid = (message: string, details?: unknown) => new AppError("VALIDATION", message, details);
export const conflict = (message: string, details?: unknown) => new AppError("CONFLICT", message, details);
export const forbidden = (message = "You don't have permission to do that") => new AppError("FORBIDDEN", message);

/** Postgres error codes we translate into friendly errors instead of 500s. */
export function translateDbError(err: unknown): unknown {
  const e = err as { code?: string; constraint?: string; cause?: { code?: string; constraint?: string } };
  const code = e?.code ?? e?.cause?.code;
  const constraint = e?.constraint ?? e?.cause?.constraint ?? "";
  if (code === "23505") return conflict(`That already exists (${constraint})`);
  if (code === "23503") return conflict(`That record is still in use or refers to something missing (${constraint})`);
  if (code === "23514") return invalid(`That value isn't allowed (${constraint})`);
  if (code === "NLOCK") {
    const msg = (e as { cause?: { message?: string } }).cause?.message ?? (e as { message?: string }).message ?? "Locked";
    return new AppError("LOCKED", msg.startsWith("Failed query") ? "That record is locked" : msg);
  }
  if (code === "40001" || code === "40P01") return conflict("Someone else changed this at the same time. Please try again.");
  return err;
}
