# Terminology

An install may call some of its records by its own names: a charter operator's "job" for a work order, a school's "base" for a Flight Program. These are the install's **terminology** ([glossary](../GLOSSARY.md)). Every install uses the standard terms below until it saves a rename.

## The nine rows

| Row                            | Standard terms                                              |
| ------------------------------ | ----------------------------------------------------------- |
| Flight Program                 | Flight Program, Flight Programs                             |
| Work order                     | work order, work orders                                     |
| Job card                       | job card, job cards                                         |
| Discrepancy and problem report | discrepancy, discrepancies; problem report, problem reports |
| Parts request                  | parts request, parts requests                               |
| Purchase order                 | purchase order, purchase orders                             |
| Permission group               | permission group, permission groups                         |
| Owner portal                   | owner portal, owner portals                                 |
| Board view                     | board view, board views                                     |

A rename gives the singular, the plural and, when the first letter misleads, the article ("a" or "an"). Each word is 1–40 characters of letters, digits, single spaces and `' & - . /`. No two rows may use the same word, ignoring case; the discrepancy and the problem report share a row because they name one record, so they may. A word that names an FAA record or its parts is refused, in either number: logbook entry, inspection, maintenance record, return to service, airworthiness directive, Form 337, major repair, major alteration.

## What never follows a rename

A renamed word appears on screens, in emails and push alerts, in the refusals people read and in export headings. It never appears in:

- logbook entry text (14 CFR 43.9), release statements (43.11(b)) or any other 91.417 record wording;
- stored text, such as a compliance reason ("Compliance from completed work order WO-…") or an audit reason;
- CSV headings and export file names, which other tools read;
- `WO-` and `TC-` record numbers, audit action codes, URLs and glossary ids;
- any screen before sign-in, which shows no term at all;
- these docs, which keep the standard terms.

## Writing text that names a term

New text takes each term from the install's words, never from a literal, from its first commit:

| Text                                                      | Takes its words from                                                                              | Example                                                        |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| A screen                                                  | `const w = useWords()`                                                                            | ``title={`No ${w.many.workOrder}`}``                           |
| Returned text: labels, alert titles, PDF headings, emails | `wordsOf(s)`, or a `words` parameter                                                              | `` `${w.count(n, "problemReport")} open` ``                    |
| A refusal: `Rejection`, a zod message, a server refusal   | `phrase` with `T`; on the server, inside `exposeRefusals(ctx, work)` or as `refusal(ctx, phrase)` | ``new Rejection(phrase`This ${T.one.workOrder} is closed.`)``  |
| Wording that never follows a rename                       | `fixed`, or a file in `FIXED_WORDING_FILES`                                                       | ``reason: fixed`Compliance from completed work order ${n}.` `` |

A phrase's `text` is the standard wording, so tests and logs read it unchanged; the install's words are filled in only where a person reads it. The words have the forms `one`, `many`, `One`, `Many` (first letter capitalized), `a`, `A` (with the article), `count(n, key)` ("1,204 work orders") and `noun(n, key)`; `T` has each of them but `noun`. The dictionary is [`src/domain/terminology.ts`](../src/domain/terminology.ts).

## The sweep and its baseline

A test, [`scripts/terminologySweep.test.ts`](../scripts/terminologySweep.test.ts), counts the standard terms still written as literals, file by file, and runs with every `npm test`, so in `npm run check` and CI too. It reads every `.ts` and `.tsx` file under `src/` and `convex/`, and counts each standard form, in any case and with its words split by white space or joined by a hyphen, in:

- JSX text;
- template text;
- string literals that contain white space or start with a capital (one lower-case word is a kind, an id or a route).

It skips imports, object and class keys, `className` values, `console` calls, `fixed` templates, a hyphenated form right after `(`, `/` or `#` (a link target, path or anchor), tests, fixtures and the files listed in `FIXED_WORDING_FILES` in [`scripts/terminologySweep.ts`](../scripts/terminologySweep.ts), each listed with its reason.

[`scripts/terminologyBaseline.json`](../scripts/terminologyBaseline.json) holds each file's count; a file not listed counts zero. Every file must count exactly its entry:

- new text never raises a count: it uses the words above;
- a commit that removes a term lowers that file's entry in the same commit;
- a new file counts zero.

When the counts differ, the test's failure prints them all as JSON. After checking that every change is a term you removed, copy it into the baseline.

To list a file as fixed wording, add it to `FIXED_WORDING_FILES` with the reason its wording never follows a rename, in the commit that creates the file. A listed file must exist.

## Renaming terms

The setting that renames terms arrives once every file counts zero. Then the baseline is deleted and the sweep requires zero in every file.
