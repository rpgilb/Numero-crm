import { api } from "@/server/api";
import { AppError } from "@/server/errors";
import { claimTask, deleteTask, getTask, setTaskStatus, updateTask } from "@/server/services/tasks";

type P = { id: string };
export const GET = api<P>(({ actor, params }) => getTask(actor, params.id));

/**
 * Body: { status?, force?, claim?, expectedVersion?, ...detail fields }
 * Status changes and detail edits can't be mixed in one call, so each is checked by its own rules.
 */
export const PATCH = api<P>(async ({ actor, params, body }) => {
  const { status, force, claim, expectedVersion, ...rest } = await body();
  const hasDetails = Object.keys(rest).length > 0;
  if ([status !== undefined, claim === true, hasDetails].filter(Boolean).length > 1)
    throw new AppError("VALIDATION", "Send a status change, a claim, or detail edits, one at a time");
  if (claim === true) return claimTask(actor, params.id);
  if (status !== undefined)
    return setTaskStatus(actor, params.id, status as never, { force: force === true, expectedVersion: expectedVersion as number | undefined });
  return updateTask(actor, params.id, rest as never, expectedVersion as number | undefined);
});
export const DELETE = api<P>(async ({ actor, params }) => {
  await deleteTask(actor, params.id);
});
