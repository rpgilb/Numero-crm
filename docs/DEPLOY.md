# Deploying numero® PM

## 1. Database

Use a managed Postgres 16 with **point-in-time recovery** and daily backups kept at least 30 days (for example Neon, Supabase, AWS RDS or Render Postgres). Put it in the same region as the app (Sydney is closest).

- Create a database and a user that owns it.
- Turn on PITR. Test a restore once before go-live, and put a calendar reminder to test it every quarter.
- Keep the connection string out of the repo.

## 2. Google sign-in

Google Cloud console > APIs & Services > Credentials > Create OAuth client ID > Web application.

- Authorised redirect URI: `https://YOUR-DOMAIN/api/auth/callback/google`
- OAuth consent screen: **Internal** (so only numeroagency.co.nz accounts can use it).

## 3. Environment variables

| Name | Value |
|---|---|
| `DATABASE_URL` | Postgres connection string (with `?sslmode=require` if the host needs it) |
| `AUTH_SECRET` | `openssl rand -base64 32` |
| `AUTH_URL` | `https://YOUR-DOMAIN` |
| `AUTH_GOOGLE_ID` / `AUTH_GOOGLE_SECRET` | from step 2 |
| `ALLOWED_EMAIL_DOMAIN` | `numeroagency.co.nz` |
| `APP_TIMEZONE` | `Pacific/Auckland` |
| `DEV_LOGIN` | leave unset (the app refuses to start if it's `true` in production) |
| `DB_POOL_MAX` | optional, default 10 |
| `API_RATE_LIMIT_PER_MIN` | optional, default 300 per token |

## 4. Host

Any Node 22 host works (Render, Railway, Fly.io, a VM), or use the `Dockerfile`, which runs migrations on start and has a health check.

Without Docker:

```bash
npm ci
npm run build
npm run db:migrate
npm start
```

Run a single instance to begin with. The API rate limiter is in memory; if you scale to several instances, move it to a shared store (Redis) or rely on the host's rate limiting.

## 5. First run

```bash
npm run db:seed                                   # skills, service lines, starter templates (no demo data)
npm run admin:create -- richie@numeroagency.co.nz "Richie Gilbert"
```

Sign in, then add staff, rates and capacity under **Admin**.

## 6. Monitoring

- Point an uptime monitor at `/api/health` (returns 200 when the app can reach the database).
- Send logs to the host's log viewer. API errors log a reference id that's also returned to the caller.

## 7. Changing the schema

Edit `src/db/schema.ts`, run `npm run db:generate`, review the SQL in `drizzle/`, commit it. Migrations apply on the next deploy. Never edit a migration that has already run in production.

## Known dev-only advisory

`npm audit` reports a moderate esbuild advisory inside `drizzle-kit`. It only affects the local migration generator's dev server, which this project doesn't use, and isn't shipped to production.
