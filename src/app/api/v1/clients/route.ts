import { api } from "@/server/api";
import { createClient, listClients } from "@/server/services/clients";

export const GET = api(({ actor, query }) => listClients(actor, { includeInactive: query.get("includeInactive") === "true" }));
export const POST = api(async ({ actor, body }) => createClient(actor, (await body()) as never), { status: 201 });
