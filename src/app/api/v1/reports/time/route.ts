import { api, optStr } from "@/server/api";
import { timeReport, utilisationReport } from "@/server/services/reports";

/** ?from&to&groupBy=client|project|user|skill|service_line|task|day|week, or groupBy=utilisation */
export const GET = api(({ actor, query }) => {
  const from = query.get("from") ?? "";
  const to = query.get("to") ?? "";
  if (query.get("groupBy") === "utilisation") return utilisationReport(actor, { from, to });
  return timeReport(actor, {
    from,
    to,
    groupBy: optStr(query.get("groupBy")) as never,
    clientId: optStr(query.get("clientId")),
    projectId: optStr(query.get("projectId")),
    userId: optStr(query.get("userId")),
  });
});
