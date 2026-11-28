import { api } from "@/server/api";
import { getTemplate } from "@/server/services/templates";

export const GET = api<{ id: string }>(({ actor, params }) => getTemplate(actor, params.id));
