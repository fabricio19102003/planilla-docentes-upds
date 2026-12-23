# UPDS Cobija: working agreement

Mandatory for every change in this repository, made by a person or by an agent. If a rule cannot be met, say so in the
pull request and explain why; never skip it silently.

## Design and code
- Understand the existing flow first. Reuse the services, components and helpers that already exist.
- One responsibility per module: routers translate HTTP, `app/services` holds the rules, models hold the data. Pages
  compose components; pure logic lives in `frontend/src/lib`.
- Keep business rules in pure functions, separate from the database, the network and the clock (pass `today` in).
- No spaghetti: no copied logic, hidden side effects, circular imports, magic values or dead code. Split a function or
  file when it mixes concerns, not to reach a line count.
- Build what is needed now. Add an abstraction only when it isolates a real dependency or removes real duplication.

## Database
- Every schema change is an Alembic migration with a working downgrade, tested on PostgreSQL. Prefer additive changes.
- Protect invariants in the database: foreign keys, NOT NULL, CHECK and unique (partial when needed) constraints.
- Index what real queries filter, join or sort by, and nothing else. Never ship an N+1: load each page with a fixed
  number of queries.
- Paginate lists. Lock the row (`with_for_update`) before a state change that depends on its current state.
- Keep transactions short: never call an external service while one is open.

## Performance and scale
- Slow or external work runs in a worker with a timeout, bounded retries with backoff, and idempotent processing. It never
  runs inside a request.
- The API has several processes: keep no shared state in memory.
- Measure before optimizing, and state the measurement. Respect the frontend bundle budget.

## Security and privacy
- Check authentication, permission and ownership on the server for every endpoint. Validate every input, including the
  real type and size of files. Treat text read from a document or returned by a model as untrusted data.
- Secrets come from environment settings. Never commit, log or return them.
- Collect and share the least personal data possible. Never log document contents. Record who decided what, and when.
- An uncertain automatic decision goes to a person; it is never approved by default.

## Quality
- Write the failing test first when behavior changes. Cover the rule, its limits, its errors and permissions, and keep the
  previous behavior of shared code covered.
- Tests, documentation and code travel in the same commit. Use Conventional Commits and small, reviewable pull requests.
- Before delivery run the backend suite and, for frontend changes, the checks, `tsc`, lint, build and touched Playwright
  tests. Report exactly what ran and what failed.
- Staff and student copy uses «tú» (`docs/copy-glossary.md`); student copy exists in Spanish and Portuguese.
- Check UI in light and dark, desktop and mobile, with keyboard access and visible errors.
- Every risky feature has a way to turn it off, and every release has a rollback.
