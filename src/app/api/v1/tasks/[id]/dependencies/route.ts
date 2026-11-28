import { api } from "@/server/api";
import { addDependency, removeDependency } from "@/server/services/tasks";

type P = { id: string };
export const POST = api<P>(async ({ actor, params, body }) => {
  await addDependency(actor, params.id, String((await body()).dependsOnTaskId ?? ""));
});
export const DELETE = api<P>(async ({ actor, params, query }) => {
  await removeDependency(actor, params.id, query.get("dependsOnTaskId") ?? "");
});
