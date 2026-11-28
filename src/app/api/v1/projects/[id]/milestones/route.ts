import { api } from "@/server/api";
import { addMilestone } from "@/server/services/projects";

export const POST = api<{ id: string }>(async ({ actor, params, body }) => addMilestone(actor, params.id, (await body()) as never), { status: 201 });
