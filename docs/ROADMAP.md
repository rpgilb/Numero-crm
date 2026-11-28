# Roadmap

## Before go-live (version 1)

1. **Dan reviews the code** and deploys to a staging URL (docs/DEPLOY.md).
2. **Rebuild the real templates** from the pricing calculator as blocks: Content asset, Account management, SEO Technical, Link building, Ads blocks, then the Essentials, Growth and Dominate project templates. Claude can do this through the API.
3. **Import from Accelo:** staff and rates, active clients, and open projects. Recommended approach: start each live client on a fresh project from the new templates at their next cycle, rather than copying half-finished Accelo projects across. Bring historical time in as a read-only CSV archive, or import it and lock it.
4. **Pilot** with one pod for two billing cycles, running Accelo in parallel for invoicing.
5. **Security check** before everyone moves: review sign-in, roles and the API with Dan; consider a short external pen test.
6. Point Claude's skills (meeting prep, post-meeting admin, Friday wins, Reply Desk) at the new API instead of Accelo, one at a time.

## Phase 2: sales pipeline

Deals with stages (lead, qualified, discovery, proposal, won, lost), value, owner, next step and source; a board view; won deals create the client and the project from the chosen template. Contacts per client. The schema already separates clients from projects so this slots in.

## Phase 3: Xero invoicing

- Each client links to a Xero contact (`clients.xero_contact_id` is already there).
- Retainer invoices raised on a schedule; time-based invoices built from unlocked, billable time.
- When an invoice is created in Xero, its number is written to each time entry (`time_entries.invoice_ref`). From then on that time can't change; the database already enforces this.
- Then set the lock date for the month.

## Things v1 deliberately leaves out

- Client portal and sign-offs (approvals happen in Docs and Slides).
- Email capture and notifications. A daily "your tasks" email or Google Chat message is a small add.
- File attachments (link to Drive instead).
- A visual template editor (templates are JSON, which Claude can write and validate through the API).
- Multi-instance rate limiting (fine on one server).
