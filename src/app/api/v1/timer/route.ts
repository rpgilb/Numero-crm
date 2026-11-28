import { api } from "@/server/api";
import { discardTimer, getTimer, startTimer, stopTimer } from "@/server/services/time";

export const GET = api(async ({ actor }) => (await getTimer(actor)) ?? null);
/** Start a timer: { taskId } or { projectId }. A running timer is logged first. */
export const POST = api(async ({ actor, body }) => startTimer(actor, (await body()) as never), { status: 201 });
/** Stop and log: DELETE /api/v1/timer. Discard without logging: DELETE /api/v1/timer?discard=true */
export const DELETE = api(async ({ actor, query }) => {
  if (query.get("discard") === "true") {
    await discardTimer(actor);
    return { discarded: true };
  }
  return stopTimer(actor);
});
