# Domain Docs

How the engineering skills should use this product's domain documentation when exploring the codebase. This repository is one context: one glossary and one set of ADRs cover the whole app, browser and server alike.

## Before exploring, read these

- **`GLOSSARY.md`** at the repo root: the domain terms (Flight Program, Status record, Overdue and the rest) and the synonyms to avoid.
- **`CONTEXT.md`** at the repo root: the system map, the layers and the rules between them.
- **`docs/adr/`**: read the ADRs that touch the area you are about to work in. The ADR table in `CONTEXT.md` indexes them and notes which are superseded.

## File structure

```
/
├── GLOSSARY.md                          ← the one glossary
├── CONTEXT.md                           ← system map and boundary rules
├── docs/
│   ├── adr/                             ← every architecture decision
│   └── handbook/
│       └── 1-start-here/glossary.md     ← copy of GLOSSARY.md for readers
└── src/domain/glossaryTerms.ts          ← the app's plain-language term tips
```

## Changing the glossary

Edit `GLOSSARY.md`, then copy the change into `docs/handbook/1-start-here/glossary.md`: `scripts/glossarySync.test.ts` fails when the two differ from the first section on. If the change alters what a term means, keep the plain-language text in `src/domain/glossaryTerms.ts` consistent with it. Use `/domain-modeling` to sharpen terms or record a decision.

## Use the glossary's vocabulary

When your output names a domain concept (in an issue title, a refactor proposal, a hypothesis, a test name), use the term as defined in `GLOSSARY.md`. Don't drift to synonyms the glossary explicitly avoids.

If the concept you need isn't in the glossary yet, that's a signal: either you're inventing language the project doesn't use (reconsider) or there's a real gap (note it for `/domain-modeling`).

## Flag ADR conflicts

If your output contradicts an accepted ADR, surface it explicitly rather than silently overriding it. A change that goes against an ADR needs a new ADR that amends or supersedes it:

> _Contradicts ADR-0003 (one command transaction), but worth reopening because…_
