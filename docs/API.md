# numero® PM API

Base: `https://YOUR-DOMAIN/api/v1`. Send `Authorization: Bearer nmo_...` (create a token under **Account**). The token acts as its owner, with the same permissions.

Responses are `{ "data": ... }` or `{ "error": { "code", "message", "details" } }`.

| Code | HTTP | Meaning |
|---|---|---|
| VALIDATION | 400 | Bad input; `details` lists each problem |
| UNAUTHENTICATED | 401 | Missing, wrong, expired or revoked token, or inactive staff |
| FORBIDDEN | 403 | Your role can't do that |
| NOT_FOUND | 404 | |
| CONFLICT | 409 | A rule stopped it (open checklist, waiting on dependencies, changed by someone else, closed project) |
| LOCKED | 423 | Time is in a locked period or invoiced |
| RATE_LIMITED | 429 | Over 300 requests a minute |

Dates are `YYYY-MM-DD`. Durations are whole minutes.

## Endpoints

| Method | Path | Notes |
|---|---|---|
| GET | `/me` | Token owner |
| GET | `/staff` | Staff and skills (ids for assigning) |
| GET, POST | `/clients` | POST `{ name, accountManagerId?, notes? }` (managers) |
| GET | `/projects?status=active,planning&clientId=&q=` | With budget, logged, open and overdue counts |
| POST | `/projects` | `{ clientId, name, startDate, templateId?, managerId?, serviceLineId?, endDate?, budgetMinutes?, billable?, fields? }` |
| GET, PATCH | `/projects/{id}` | GET returns milestones, tasks, checklists, dependencies. PATCH any project field plus `expectedVersion` |
| GET | `/projects/{id}/budget` | Budget vs logged by milestone |
| POST | `/projects/{id}/milestones` | `{ name, parentId?, startDate?, dueDate? }` |
| GET | `/tasks?assignee=me&status=active,pending&projectId=&dueOnOrBefore=` | `assignee` is `me`, `none` or a staff id |
| POST | `/tasks` | `{ projectId, name, milestoneId?, assigneeId?, skillId?, budgetMinutes?, startDate?, dueDate?, description?, checklist?: string[], dependsOn?: taskId[] }` |
| GET, PATCH, DELETE | `/tasks/{id}` | PATCH one of: `{ status, force?, expectedVersion? }`, `{ claim: true }`, or detail fields `{ name, description, assigneeId, ... , expectedVersion? }` |
| POST | `/tasks/{id}/checklist` | `{ text }` |
| POST, DELETE | `/tasks/{id}/dependencies` | POST `{ dependsOnTaskId }`, DELETE `?dependsOnTaskId=` |
| PATCH, DELETE | `/checklist/{itemId}` | PATCH `{ done: true }` |
| GET | `/time?from=&to=&userId=&projectId=` | Your own unless you're a manager (`userId=all`) |
| POST | `/time` | `{ taskId? , projectId?, date, minutes, notes?, billable?, userId? }` |
| PATCH, DELETE | `/time/{id}` | PATCH `{ date?, minutes?, notes?, billable?, taskId?, projectId?, expectedUpdatedAt? }` |
| GET, POST, DELETE | `/timer` | POST `{ taskId }` or `{ projectId }` starts. DELETE stops and logs. `DELETE ?discard=true` throws it away |
| GET | `/reports/time?from=&to=&groupBy=` | `client`, `project`, `user`, `skill`, `service_line`, `task`, `day`, `week`, or `utilisation` |
| GET, POST | `/templates` | POST creates or updates (`id`, `expectedVersion`) after full validation |
| GET | `/templates/{id or slug}` | |

Health check (no token): `GET /api/health`.

## Template format

```json
{
  "milestone": {
    "key": "content-asset",
    "name": "Content asset",
    "durationDays": 21,
    "tasks": [
      { "key": "plan", "name": "Content Planning", "skill": "Content Planning", "budgetMinutes": 10, "checklist": ["Read the brief"] },
      { "key": "write", "name": "Write Content", "skill": "Content Writing", "budgetMinutes": 110, "dependsOn": ["plan"], "startOffsetDays": 2, "durationDays": 5 },
      { "key": "rev1", "name": "Revisions 1", "budgetMinutes": 30, "provisional": true, "dependsOn": ["write"] }
    ],
    "children": []
  }
}
```

A project template:

```json
{
  "parts": [
    { "type": "milestone", "milestone": { "key": "activation", "name": "Activation", "tasks": [] } },
    { "type": "block", "block": "content-asset", "repeat": 12, "everyMonths": 1, "startMonth": 0 }
  ]
}
```

Saving checks: unique keys, every dependency exists, no loops, skills exist, referenced blocks exist and are active.
