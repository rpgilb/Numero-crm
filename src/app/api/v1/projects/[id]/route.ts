import { api } from "@/server/api";
import { getProject, updateProject } from "@/server/services/projects";

type P = { id: string };
export const GET = api<P>(({ actor, params }) => getProject(actor, params.id));
export const PATCH = api<P>(async ({ actor, params, body }) => {
  const { expectedVersion, ...rest } = await body();
  return updateProject(actor, params.id, rest as never, expectedVersion as number | undefined);
});
