import { api } from "@/server/api";
import { deleteTime, updateTime } from "@/server/services/time";

type P = { id: string };
export const PATCH = api<P>(async ({ actor, params, body }) => {
  const { expectedUpdatedAt, ...rest } = await body();
  return updateTime(actor, params.id, rest as never, expectedUpdatedAt as string | undefined);
});
export const DELETE = api<P>(async ({ actor, params }) => {
  await deleteTime(actor, params.id);
});
