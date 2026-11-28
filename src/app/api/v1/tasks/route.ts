import { api, list, optStr } from "@/server/api";
import { createTask, listTasks } from "@/server/services/tasks";

export const GET = api(({ actor, query }) =>
  listTasks(actor, {
    assigneeId: optStr(query.get("assignee")) as never,
    projectId: optStr(query.get("projectId")),
    status: list(query.get("status")) as never,
    dueOnOrBefore: optStr(query.get("dueOnOrBefore")),
    limit: query.get("limit") ? Number(query.get("limit")) : undefined,
  }),
);
export const POST = api(async ({ actor, body }) => createTask(actor, (await body()) as never), { status: 201 });
