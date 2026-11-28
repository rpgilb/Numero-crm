import { api } from "@/server/api";
import { addChecklistItem } from "@/server/services/tasks";

export const POST = api<{ id: string }>(async ({ actor, params, body }) => addChecklistItem(actor, params.id, String((await body()).text ?? "")), {
  status: 201,
});
