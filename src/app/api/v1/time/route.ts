import { api, optStr } from "@/server/api";
import { listTime, logTime } from "@/server/services/time";

export const GET = api(({ actor, query }) =>
  listTime(actor, {
    from: query.get("from") ?? "",
    to: query.get("to") ?? "",
    userId: optStr(query.get("userId")) as never,
    projectId: optStr(query.get("projectId")),
  }),
);
export const POST = api(async ({ actor, body }) => logTime(actor, (await body()) as never), { status: 201 });
