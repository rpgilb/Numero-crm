import { api, optStr } from "@/server/api";
import { listTemplates, saveTemplate } from "@/server/services/templates";

export const GET = api(({ actor, query }) => listTemplates(actor, { kind: optStr(query.get("kind")) as never }));
/** Create or update ({ id, expectedVersion, ... }) a template. Fully validated before saving. */
export const POST = api(async ({ actor, body }) => saveTemplate(actor, (await body()) as never), { status: 201 });
