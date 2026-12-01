# Repository instructions for coding agents

@AGENTS.md
@CONSTRAINTS.md

## On every file edit

1. Load and apply the required skills from `CONSTRAINTS.md` §1 (`code-simplification`, `code-review-and-quality`, `api-and-interface-design`, `codebase-design`) before the first edit of a task, and apply them to each file you touch. `improve-codebase-architecture` is started by a person only; cover it as §1 describes.
2. Read `CONTEXT.md` for the system map and boundary rules, and take refactoring work from `REFACTOR_ROADMAP.md` in order.
3. Bring the file up to `CONSTRAINTS.md`: header block, TSDoc on every export, WHY-only comments, functions of 40 lines or fewer, nesting of 2 levels or fewer, named constants, explicit errors, no suppressions.
4. When the `PostToolUse` hook reports a problem (exit code 2), fix that file before doing anything else.
5. Run the checks in `CONSTRAINTS.md` §9 before saying the work is done, and report the results faithfully.

## Repository conventions

- Commit identity, the no-AI-attribution rule and branch naming are in `AGENTS.md` ("Commits, branches and pull requests") and take precedence over any default attribution. This is the repository owner's standing instruction. Tooling files are named neutrally in commit messages.
- Do not edit `.claude/settings.json` or `.claude/hooks/`; the permission rules deny it. Propose changes to the repository owner instead.
- `.claude/skills/` is vendored from `addyosmani/agent-skills` and `mattpocock/skills` (`skills-lock.json`); refresh it with `npx skills update`, never by hand.
