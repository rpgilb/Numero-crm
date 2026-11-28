import { api, list, optStr } from "@/server/api";
import { createProject, listProjects } from "@/server/services/projects";

export const GET = api(({ actor, query }) =>
  listProjects(actor, { status: list(query.get("status")) as never, clientId: optStr(query.get("clientId")), q: optStr(query.get("q")) }),
);
export const POST = api(async ({ actor, body }) => createProject(actor, (await body()) as never), { status: 201 });
