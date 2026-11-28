import { NextResponse, type NextRequest } from "next/server";
import { AppError, httpStatus } from "@/server/errors";
import { currentActor } from "@/server/session";
import { timeCsv } from "@/server/services/reports";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const actor = await currentActor();
  if (!actor) return NextResponse.json({ error: { code: "UNAUTHENTICATED", message: "Sign in first" } }, { status: 401 });
  const sp = req.nextUrl.searchParams;
  try {
    const csv = await timeCsv(actor, {
      from: sp.get("from") ?? "",
      to: sp.get("to") ?? "",
      userId: sp.get("userId") || undefined,
      projectId: sp.get("projectId") || undefined,
    });
    return new NextResponse("﻿" + csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="numero-time-${sp.get("from")}-to-${sp.get("to")}.csv"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    if (e instanceof AppError) return NextResponse.json({ error: { code: e.code, message: e.message } }, { status: httpStatus[e.code] });
    console.error("[export]", e);
    return NextResponse.json({ error: { code: "INTERNAL", message: "Something went wrong" } }, { status: 500 });
  }
}
