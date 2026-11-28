import { api } from "@/server/api";
import { AppError } from "@/server/errors";
import { removeChecklistItem, toggleChecklistItem } from "@/server/services/tasks";

type P = { itemId: string };
export const PATCH = api<P>(async ({ actor, params, body }) => {
  const { done } = await body();
  if (typeof done !== "boolean") throw new AppError("VALIDATION", "done must be true or false");
  return toggleChecklistItem(actor, params.itemId, done);
});
export const DELETE = api<P>(async ({ actor, params }) => {
  await removeChecklistItem(actor, params.itemId);
});
