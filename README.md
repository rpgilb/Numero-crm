# numero® PM

Project management, time tracking and reporting for numero®. Built to replace the parts of Accelo numero actually uses, and to be driven by Claude as easily as by people.

**Version 1 covers:** clients, projects built from block templates, milestones, tasks with checklists and dependencies, time tracking (timesheets and timers), reporting, Google sign-in, an API and an MCP server for Claude.
**Planned next:** sales pipeline (phase 2) and Xero invoicing (phase 3). See [docs/ROADMAP.md](docs/ROADMAP.md).

---

## How it works

**Templates.** A *block* is one reusable milestone with its tasks, checklists, budgets and dependencies (for example "Content asset" or "Account management"). A *project template* stacks one-off milestones and blocks, and can repeat a block every month. Creating a project from "Search Visibility Essentials" builds all 12 months in one go, with dates set from the start date.

**Tasks.**
- Tasks with no dependencies start active. Tasks with dependencies wait, and start automatically the moment everything they wait on is done.
- Provisional tasks (for example revision rounds) are created but only start if someone activates them.
- A task can't be completed while its checklist has open items, because the checklist is the process. Managers can override, and the override is recorded.
- Staff change the status and checklist of their own tasks. Managers edit structure, assign work and override.

**Time.**
- Log against a task (preferred) or a project. Type durations as `1:30`, `1h30m`, `1.5` or `90m`.
- One running timer per person. Starting a new one logs the old one first.
- Each person's charge and cost rates are copied onto every entry when it's logged, so changing a rate never rewrites history.
- An admin sets a **lock date** after each month is invoiced. Nothing on or before it can be added, changed or deleted.

**Reports.** Time grouped by client, project, staff, skill, service line, task, day or week. Value (billable time at charge rate) for managers and admins, cost and margin for admins only. Utilisation against each person's weekly capacity. Budget vs logged per milestone. CSV export.

**Who sees what.**

| | Staff | Manager | Admin |
|---|---|---|---|
| See projects and tasks | ✓ | ✓ | ✓ |
| Work their own tasks, log their own time | ✓ | ✓ | ✓ |
| Create clients, projects, tasks, templates | | ✓ | ✓ |
| See and edit anyone's time | | ✓ | ✓ |
| See dollar values in reports | | ✓ | ✓ |
| Staff, rates, cost, lock date, custom fields, audit log | | | ✓ |

## What makes it hard to break

- **Every rule lives in one place** (`src/server/services`). The web app, the API and Claude all go through it, so no route can skip a check.
- **Every change is a single database transaction.** If anything fails, nothing is half-saved.
- **The database enforces the critical rules too**, so a script or a future bug can't get around them: locked time and invoiced time can't change, the audit log can't be edited or deleted, tasks and milestones can't point across projects, and minutes, dates and budgets are range-checked.
- **Concurrent edits are safe.** Simultaneous time entries can't push a day past 24 hours, two "stop timer" clicks can't log twice, and editing a task or project someone else just changed is rejected with "reload and try again" instead of silently overwriting.
- **Everything is audited**: who changed what, when, and from where (web or API).
- **Sign-in is Google only**, restricted to the numero domain *and* to people an admin has added as active staff. Deactivating someone cuts off their web session and API tokens immediately.
- **API tokens** are stored only as hashes, shown once, expire, can be revoked, and are rate limited.
- **Input is validated** everywhere, CSV exports are protected against spreadsheet formula injection, and security headers are set on every response.
- **Automated tests** (22) run against a real Postgres and cover the rules above, including the race conditions and the database-level guards. CI runs them on every push.

## Run it locally

Needs Node 22 and Postgres 16.

```bash
npm ci
cp .env.example .env            # then set AUTH_SECRET and, for local use, DEV_LOGIN=true
createdb numero_dev && createdb numero_test
npm run db:migrate
npm run db:seed -- --demo       # skills, service lines, starter templates and demo data
npm run dev                     # http://localhost:3000
```

With `DEV_LOGIN=true` you can sign in as `richie@`, `simone@` or `writer@numeroagency.co.nz` without Google. The app refuses to start if `DEV_LOGIN` is on in production.

```bash
npm test          # tests against numero_test (rebuilt from the migrations every run)
npm run check     # typecheck + tests + production build
```

## Deploy (for Dan)

See [docs/DEPLOY.md](docs/DEPLOY.md). Short version: managed Postgres with point-in-time recovery, a Node host (or the Dockerfile), a Google OAuth client, set the environment variables, run `npm run admin:create -- richie@numeroagency.co.nz "Richie Gilbert"`, then sign in.

## Connect Claude

1. Sign in, open **Account**, create a token called "Claude".
2. Add the MCP server to Claude:

```json
{
  "mcpServers": {
    "numero-pm": {
      "command": "npx",
      "args": ["tsx", "/path/to/numero-pm/mcp/server.mts"],
      "env": { "NUMERO_PM_URL": "https://pm.numeroagency.co.nz", "NUMERO_PM_TOKEN": "nmo_..." }
    }
  }
}
```

Claude then has 17 tools (list and update tasks, tick checklists, log time, run reports, build projects from templates) with exactly the permissions of the token's owner. The REST API is documented in [docs/API.md](docs/API.md).

## Code map

```
src/db/schema.ts            tables, constraints, indexes
drizzle/                    migrations (0001_guards.sql holds the database-level rules)
src/server/services/        all business rules: projects, tasks, templates, time, reports, admin, tokens
src/server/actor.ts         roles and permissions
src/app/(app)/              web pages
src/app/actions.ts          form handlers (thin wrappers over services)
src/app/api/v1/             REST API (thin wrappers over services)
mcp/server.mts              MCP server for Claude
tests/                      tests against real Postgres
scripts/                    migrate, seed, create-admin
```
