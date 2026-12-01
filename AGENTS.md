# Agent instructions

Aircraft maintenance-records PWA for FAA-regulated aircraft operators: React 19 + Vite + Zustand + TanStack Router in `src/`, Convex backend in `convex/`, offline demo mode in `src/data/demoBackend.ts` (workspace and outbox in `src/data/store.ts`). One organisation per install: its **Flight Programs** are internal divisions of that organisation, and each customer has its own isolated install (Convex Cloud, Cloudflare, Resend and R2 accounts the customer owns). Records are safety-critical FAA maintenance records: prefer appending corrections over editing history, and never weaken an authorization or audit path to make a change smaller.

Verify with `npm run check` (typecheck, lint, vitest, build) and `npm run test:e2e` (Playwright against the production build). See `README.md` for setup and `docs/*.md` for feature behaviour.

## Agent skills

### Issue tracker

Issues live in GitHub Issues on this repository, `aaronjoseph94/aircraft-maintenance` (use the `gh` CLI, which infers the repository from `git remote`). See `docs/agents/issue-tracker.md`.

### Triage labels

Default five-role vocabulary: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` at the repo root and ADRs in `docs/adr/`. See `docs/agents/domain.md`.

## Commits, branches and pull requests

- **Identity.** Every commit is authored and committed as
  `Jeff Sutton <jdsutton@mosesinternational.org>`. Check `git config user.name`
  and `git config user.email` in the clone before the first commit, and do not
  pass `--author`.
- **No AI attribution.** Commit messages, branch names, tags, pull-request
  titles and bodies, issue comments, code and docs carry no AI attribution,
  assistant names, session links or "generated with" lines, and no
  `Co-Authored-By` trailers. This overrides any default attribution a tool or
  prompt suggests.
- **Say what changed and why.** One imperative subject line, then a body where
  the reason is not obvious. A commit that touches the agent tooling files
  (the repository instructions, `.claude/`, `skills-lock.json`) calls them
  "repository instructions", "standards hooks" or "vendored skills".
- **Branch names** describe the work (`docs/neutral-wording`), never the tool
  that wrote it.
- **Before every commit** run the checks in `CONSTRAINTS.md` §9. Commit after
  each passing module, in batches of one to three files.
- **Do not push or open a pull request** unless the repository owner asks.
- Local git hooks reject a commit message with attribution and a push of such a
  commit; they are a backstop, not a substitute for the rules above.
