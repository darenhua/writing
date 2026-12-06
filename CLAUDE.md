# writing

- Read README.md first: one backend (src/server.ts: MCP + /api/v1 + turn worker), a static frontend (web/), Studio (src/mastra), all on the domain layer in src/domain.
- Dev databases are local Docker Postgres (`npm run db:up`): `writing_main` here, `writing_slotN` in slots. POSTGRES_URL is in `.env`.
- Prod schema changes ship only as migrations: edit `src/domain/db/schema.ts`, `npm run db:generate`, read and commit the SQL. Release applies them on boot.
- Never run `seed:demo`, `db:reset` or the tests against a non-loopback URL.
- Prod is read-only inspection only: `pdev db tunnel`, then `pdev db url writing --tunnel`.
- Web UI uses ui-sdk web components: read AGENTS.md (ui-sdk section) before changing web/.
