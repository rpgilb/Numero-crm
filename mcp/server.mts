/**
 * numero PM MCP server: lets Claude read and update projects, tasks and time through the REST API,
 * with exactly the permissions of the person whose token it uses.
 *
 * Run:  NUMERO_PM_URL=https://pm.numeroagency.co.nz NUMERO_PM_TOKEN=nmo_... npx tsx mcp/server.mts
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const BASE = (process.env.NUMERO_PM_URL ?? "").replace(/\/$/, "");
const TOKEN = process.env.NUMERO_PM_TOKEN ?? "";
if (!BASE || !TOKEN) {
  console.error("Set NUMERO_PM_URL and NUMERO_PM_TOKEN");
  process.exit(1);
}

async function call(method: string, path: string, body?: unknown) {
  const res = await fetch(BASE + path, {
    method,
    headers: { Authorization: `Bearer ${TOKEN}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(30_000),
  });
  const text = await res.text();
  const json = text ? JSON.parse(text) : {};
  if (!res.ok) {
    const msg = json?.error?.message ?? `HTTP ${res.status}`;
    return { content: [{ type: "text" as const, text: `Error (${json?.error?.code ?? res.status}): ${msg}` }], isError: true };
  }
  return { content: [{ type: "text" as const, text: JSON.stringify(json.data ?? null, null, 2) }] };
}

const qs = (o: Record<string, unknown>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null && v !== "") p.set(k, Array.isArray(v) ? v.join(",") : String(v));
  const s = p.toString();
  return s ? `?${s}` : "";
};

const server = new McpServer({ name: "numero-pm", version: "0.1.0" });
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe("YYYY-MM-DD");
const taskStatus = z.enum(["provisional", "pending", "active", "complete", "cancelled"]);

server.registerTool("whoami", { description: "Who the token belongs to and their role." }, () => call("GET", "/api/v1/me"));

server.registerTool(
  "list_staff_and_skills",
  { description: "All staff (ids, names, roles) and skills. Use to resolve names to ids before assigning." },
  () => call("GET", "/api/v1/staff"),
);

server.registerTool("list_clients", { description: "Active clients." }, () => call("GET", "/api/v1/clients"));

server.registerTool(
  "list_projects",
  {
    description: "Projects with budget vs logged time and open/overdue task counts.",
    inputSchema: { q: z.string().optional(), status: z.array(z.enum(["planning", "active", "on_hold", "complete", "cancelled"])).optional(), clientId: z.string().optional() },
  },
  (a) => call("GET", "/api/v1/projects" + qs(a)),
);

server.registerTool(
  "get_project",
  { description: "One project with its milestones, tasks, checklists, dependencies and logged time.", inputSchema: { projectId: z.string() } },
  (a) => call("GET", `/api/v1/projects/${encodeURIComponent(a.projectId)}`),
);

server.registerTool(
  "create_project",
  {
    description: "Create a project, optionally built from a project template (managers only).",
    inputSchema: { clientId: z.string(), name: z.string(), startDate: date, templateId: z.string().optional(), managerId: z.string().optional(), serviceLineId: z.string().optional() },
  },
  (a) => call("POST", "/api/v1/projects", a),
);

server.registerTool(
  "list_tasks",
  {
    description: "Tasks across open projects. assignee can be 'me', 'none' or a staff id.",
    inputSchema: { assignee: z.string().optional(), status: z.array(taskStatus).optional(), projectId: z.string().optional(), dueOnOrBefore: date.optional() },
  },
  (a) => call("GET", "/api/v1/tasks" + qs(a)),
);

server.registerTool("get_task", { description: "A task with description, checklist and dependencies.", inputSchema: { taskId: z.string() } }, (a) =>
  call("GET", `/api/v1/tasks/${encodeURIComponent(a.taskId)}`),
);

server.registerTool(
  "set_task_status",
  {
    description:
      "Move a task: active, complete, pending, provisional, cancelled. Completing needs every checklist item ticked and dependencies done. Completing starts the next tasks automatically.",
    inputSchema: { taskId: z.string(), status: taskStatus, expectedVersion: z.number().int().optional() },
  },
  (a) => call("PATCH", `/api/v1/tasks/${encodeURIComponent(a.taskId)}`, { status: a.status, expectedVersion: a.expectedVersion }),
);

server.registerTool(
  "tick_checklist_item",
  { description: "Tick or untick a checklist item on a task.", inputSchema: { itemId: z.string(), done: z.boolean() } },
  (a) => call("PATCH", `/api/v1/checklist/${encodeURIComponent(a.itemId)}`, { done: a.done }),
);

server.registerTool(
  "update_task",
  {
    description: "Edit task details (managers only): name, description, assigneeId, skillId, budgetMinutes, startDate, dueDate, billable.",
    inputSchema: {
      taskId: z.string(),
      expectedVersion: z.number().int().optional(),
      name: z.string().optional(),
      description: z.string().optional(),
      assigneeId: z.string().nullable().optional(),
      skillId: z.string().nullable().optional(),
      budgetMinutes: z.number().int().optional(),
      startDate: date.nullable().optional(),
      dueDate: date.nullable().optional(),
      billable: z.boolean().optional(),
    },
  },
  ({ taskId, ...rest }) => call("PATCH", `/api/v1/tasks/${encodeURIComponent(taskId)}`, rest),
);

server.registerTool(
  "create_task",
  {
    description: "Add a task to a project (managers only).",
    inputSchema: {
      projectId: z.string(),
      name: z.string(),
      milestoneId: z.string().optional(),
      assigneeId: z.string().optional(),
      description: z.string().optional(),
      budgetMinutes: z.number().int().optional(),
      dueDate: date.optional(),
      checklist: z.array(z.string()).optional(),
      dependsOn: z.array(z.string()).optional(),
    },
  },
  (a) => call("POST", "/api/v1/tasks", a),
);

server.registerTool(
  "log_time",
  {
    description: "Log time against a task (preferred) or a project. Minutes 1 to 1440.",
    inputSchema: { taskId: z.string().optional(), projectId: z.string().optional(), date, minutes: z.number().int(), notes: z.string().optional(), billable: z.boolean().optional() },
  },
  (a) => call("POST", "/api/v1/time", a),
);

server.registerTool(
  "list_time",
  { description: "Time entries in a date range (your own unless you're a manager).", inputSchema: { from: date, to: date, userId: z.string().optional(), projectId: z.string().optional() } },
  (a) => call("GET", "/api/v1/time" + qs(a)),
);

server.registerTool(
  "time_report",
  {
    description: "Totals for a date range grouped by client, project, user, skill, service_line, task, day or week. groupBy=utilisation gives capacity vs logged per person (managers).",
    inputSchema: { from: date, to: date, groupBy: z.string().optional(), clientId: z.string().optional(), projectId: z.string().optional(), userId: z.string().optional() },
  },
  (a) => call("GET", "/api/v1/reports/time" + qs(a)),
);

server.registerTool(
  "project_budget",
  { description: "Budget vs logged per milestone for a project.", inputSchema: { projectId: z.string() } },
  (a) => call("GET", `/api/v1/projects/${encodeURIComponent(a.projectId)}/budget`),
);

server.registerTool("list_templates", { description: "Project templates and blocks." }, () => call("GET", "/api/v1/templates"));

await server.connect(new StdioServerTransport());
