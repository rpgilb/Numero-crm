import { api } from "@/server/api";
import { projectBudgetReport } from "@/server/services/reports";

export const GET = api<{ id: string }>(({ actor, params }) => projectBudgetReport(actor, params.id));
