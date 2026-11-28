import { NextResponse, type NextRequest } from "next/server";
import type { Actor } from "./actor";
import { AppError, httpStatus } from "./errors";
import { actorFromToken } from "./services/tokens";

const MAX_BODY_BYTES = 1_000_000;
const RATE_LIMIT = Number(process.env.API_RATE_LIMIT_PER_MIN ?? 300);

// Per-token sliding window. In-memory: fine for one server; use a shared store if you run several.
const hits = new Map<string, number[]>();
function rateLimit(key: string) {
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((t) => now - t < 60_000);
  if (recent.length >= RATE_LIMIT) throw new AppError("RATE_LIMITED", "Too many requests, slow down");
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 10_000) hits.clear();
}

export interface Ctx<P> {
  actor: Actor;
  req: NextRequest;
  params: P;
  query: URLSearchParams;
  body: () => Promise<Record<string, unknown>>;
}

function errorResponse(e: unknown) {
  if (e instanceof AppError) {
    return NextResponse.json({ error: { code: e.code, message: e.message, details: e.details } }, { status: httpStatus[e.code] });
  }
  const id = crypto.randomUUID();
  console.error(`[api] ${id}`, e);
  return NextResponse.json({ error: { code: "INTERNAL", message: "Something went wrong", reference: id } }, { status: 500 });
}

/** Wraps an API route: bearer-token auth, rate limit, safe JSON parsing, consistent errors. */
export function api<P = Record<string, string>>(fn: (ctx: Ctx<P>) => Promise<unknown>, opts: { status?: number } = {}) {
  return async (req: NextRequest, route: { params: Promise<P> }) => {
    try {
      const header = req.headers.get("authorization") ?? "";
      const token = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : null;
      rateLimit(token ? token.slice(0, 16) : (req.headers.get("x-forwarded-for") ?? "anon"));
      const actor = await actorFromToken(token);
      const params = await route.params;
      const body = async () => {
        const len = Number(req.headers.get("content-length") ?? "0");
        if (len > MAX_BODY_BYTES) throw new AppError("VALIDATION", "Request body too large");
        const text = await req.text();
        if (text.length > MAX_BODY_BYTES) throw new AppError("VALIDATION", "Request body too large");
        if (!text) return {};
        try {
          const parsed = JSON.parse(text);
          if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
          return parsed as Record<string, unknown>;
        } catch {
          throw new AppError("VALIDATION", "Body must be a JSON object");
        }
      };
      const result = await fn({ actor, req, params, query: req.nextUrl.searchParams, body });
      if (result === undefined) return new NextResponse(null, { status: 204 });
      return NextResponse.json({ data: result }, { status: opts.status ?? 200, headers: { "Cache-Control": "no-store" } });
    } catch (e) {
      return errorResponse(e);
    }
  };
}

export const list = (v: string | null) => (v ? v.split(",").map((s) => s.trim()).filter(Boolean) : undefined);
export const optStr = (v: string | null) => v ?? undefined;
