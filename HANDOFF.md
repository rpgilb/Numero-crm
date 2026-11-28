# Handoff: deploying numero® PM with Claude Code

Unzip this folder, open it in Claude Code (desktop app or terminal) and paste:

> This is numero® PM, a Next.js + Postgres app that replaces Accelo for projects, time tracking and reporting. Read README.md and docs/DEPLOY.md first. Then:
> 1. Install dependencies and run `npm run check` against a local Postgres to confirm everything passes.
> 2. Create a private GitHub repo called numero-pm in our organisation and push this code.
> 3. Deploy to Render: a web service from the repo plus a managed Postgres, in the Singapore region, with point-in-time recovery. Tell me the plan and the monthly cost before creating anything paid.
> 4. Help me create the Google OAuth client (internal, numeroagency.co.nz only) and set every environment variable in docs/DEPLOY.md.
> 5. Run the migrations and the seed (no demo data), then create my admin account with `npm run admin:create`.
> 6. Check /api/health and that I can sign in. Stop and ask me before anything that costs money or can't be undone.

Everything a developer needs is in README.md, docs/DEPLOY.md, docs/API.md and docs/ROADMAP.md.
