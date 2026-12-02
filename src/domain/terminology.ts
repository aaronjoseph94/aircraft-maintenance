/**
 * Responsibility: The terms an install may rename, their forms and rename
 *   rules, and the helpers for text that names them: words, phrases, `fixed`.
 * Layer: Domain. No I/O, no React; its one state is the registry of static
 *   phrases that `phrase` fills and `relabel` reads.
 * Dependencies: zod.
 *
 * A renamed term must never reach regulatory text (14 CFR 43.9, 43.11,
 * 91.417), a stored reason, a CSV header or a WO-/TC- number. Such text is
 * written with `fixed`; a refusal is a `phrase` whose text is the standard
 * wording, shown in the install's words only where a person reads it.
 */
import { z } from "zod";

/** Every term an install may rename, in Settings order. */
export const TERM_KEYS = [
  "flightProgram",
  "workOrder",
  "jobCard",
  "discrepancy",
  "problemReport",
  "partsRequest",
  "purchaseOrder",
  "permissionGroup",
  "ownerPortal",
  "boardView",
] as const;

/** One of the {@link TERM_KEYS}. */
export type TermKey = (typeof TERM_KEYS)[number];

/**
 * A term as written mid-sentence ("work order", "Flight Program"), its plural
 * and the article before the singular.
 */
export interface TermForms {
  one: string;
  many: string;
  article: "a" | "an";
}

/**
 * The nine rows of the Words settings, in order. The discrepancy and the
 * problem report share a row because they name one record (GLOSSARY
 * "Problem report"), so they may share a word.
 */
export const TERM_ROWS: readonly (readonly TermKey[])[] = [
  ["flightProgram"],
  ["workOrder"],
  ["jobCard"],
  ["discrepancy", "problemReport"],
  ["partsRequest"],
  ["purchaseOrder"],
  ["permissionGroup"],
  ["ownerPortal"],
  ["boardView"],
];

/** What each term is called until an install renames it. Frozen. */
export const STANDARD_TERMS: Readonly<Record<TermKey, TermForms>> = freezeEach({
  flightProgram: {
    one: "Flight Program",
    many: "Flight Programs",
    article: "a",
  },
  workOrder: { one: "work order", many: "work orders", article: "a" },
  jobCard: { one: "job card", many: "job cards", article: "a" },
  discrepancy: { one: "discrepancy", many: "discrepancies", article: "a" },
  problemReport: {
    one: "problem report",
    many: "problem reports",
    article: "a",
  },
  partsRequest: { one: "parts request", many: "parts requests", article: "a" },
  purchaseOrder: {
    one: "purchase order",
    many: "purchase orders",
    article: "a",
  },
  permissionGroup: {
    one: "permission group",
    many: "permission groups",
    article: "a",
  },
  ownerPortal: { one: "owner portal", many: "owner portals", article: "an" },
  boardView: { one: "board view", many: "board views", article: "a" },
});

/** An install's renames; a term absent here keeps its standard forms. */
export type TermOverrides = Partial<Record<TermKey, TermForms>>;

const TERM_FORM_MAX = 40;
// A letter with its combining marks (Devanagari, pointed Hebrew), a digit or
// ' & - . /. Format characters such as a right-to-left override are refused.
const WORD_CHARACTER = String.raw`(?:\p{L}\p{M}*|[\p{Nd}'&./-])`;
// Runs of those, one space apart, with at least one letter somewhere.
const TERM_FORM_PATTERN = new RegExp(
  String.raw`^(?=.*\p{L})${WORD_CHARACTER}+(?: ${WORD_CHARACTER}+)*$`,
  "u",
);
const FORM_RULE = `Write each word in 1–${TERM_FORM_MAX} characters of letters, digits, single spaces and ' & - . /, with at least one letter.`;
// Names of FAA records and their parts (14 CFR Parts 39 and 43, 91.417), in
// both numbers: a term renamed to one would read as regulatory text.
const REGULATORY_KEYS = new Set(
  [
    "logbook entry",
    "logbook entries",
    "inspection",
    "inspections",
    "maintenance record",
    "maintenance records",
    "return to service",
    "returns to service",
    "airworthiness directive",
    "airworthiness directives",
    "form 337",
    "form 337s",
    "forms 337",
    "major repair",
    "major repairs",
    "major alteration",
    "major alterations",
  ].map(wordKey),
);

const termFormSchema = z
  .string()
  .trim()
  .normalize("NFC")
  // Keyboards that type ’ for an apostrophe still meet the ' rule.
  .overwrite((form) => form.replace(/[‘’]/g, "'"))
  .max(TERM_FORM_MAX, { error: FORM_RULE, abort: true })
  .regex(TERM_FORM_PATTERN, { error: FORM_RULE, abort: true })
  .refine((form) => !REGULATORY_KEYS.has(wordKey(form)), {
    error: (issue) =>
      `“${String(issue.input)}” is a regulatory word that FAA records use. Choose a different word.`,
  });

const termFormsSchema = z
  .object({
    one: termFormSchema,
    many: termFormSchema,
    article: z.enum(["a", "an"]).optional(),
  })
  .transform(({ one, many, article }): TermForms => ({
    one,
    many,
    article: article ?? articleFor(one),
  }));

/**
 * An install's stored renames. Each key is optional, so a release that does
 * not know a newer term drops it rather than refusing the whole set.
 *
 * @returns From `parse()`: the renames, trimmed, in NFC and with ‘ ’ read as
 *   ', each with its article: the one given, or a guess from the sound of
 *   the first letter, digit or initial. Unknown keys are dropped.
 * @throws {z.ZodError} From `parse()`. For a word, at most one of: "Write
 *   each word in 1–40 characters of letters, digits, single spaces and
 *   ' & - . /, with at least one letter."; "“<word>” is a regulatory word
 *   that FAA records use. Choose a different word." (either number). For a
 *   renamed term whose word is another row's word or standard word:
 *   "“<word>” is another row's word, or its standard word. Choose a
 *   different word." Words match when they agree after NFKC, lower case,
 *   and hyphens and spaces folded to one space.
 */
export const termOverridesSchema: z.ZodType<TermOverrides> = z
  .object(mapTerms(() => termFormsSchema.optional()))
  .superRefine((overrides, ctx) => {
    for (const key of TERM_KEYS) {
      const word = overrides[key] && takenWord(overrides, key);
      if (word)
        ctx.addIssue({
          code: "custom",
          path: [key],
          message: `“${word}” is another row's word, or its standard word. Choose a different word.`,
        });
    }
  });

/** One value per term for each form a sentence needs. */
export interface WordForms<V> {
  /** "work order" */
  one: Record<TermKey, V>;
  /** "work orders" */
  many: Record<TermKey, V>;
  /** "Work order": only the first letter is upper-cased. */
  One: Record<TermKey, V>;
  /** "Work orders" */
  Many: Record<TermKey, V>;
  /** "a work order" */
  a: Record<TermKey, V>;
  /** "A work order" */
  A: Record<TermKey, V>;
}

/** An install's words, for any text a person reads that is not fixed. */
export interface Words extends WordForms<string> {
  /** "1 work order", "1,204 work orders": the number, grouped, and noun. */
  count(n: number, key: TermKey): string;
  /** "work order" when `n` is 1, otherwise "work orders". */
  noun(n: number, key: TermKey): string;
}

type WordForm = keyof WordForms<unknown>;

const RENDER_FORM: Record<WordForm, (term: TermForms) => string> = {
  one: (term) => term.one,
  many: (term) => term.many,
  One: (term) => capitalize(term.one),
  Many: (term) => capitalize(term.many),
  a: (term) => `${term.article} ${term.one}`,
  A: (term) => capitalize(`${term.article} ${term.one}`),
};
const wordsByOverrides = new WeakMap<TermOverrides, Words>();

/**
 * The words of an install with these renames.
 *
 * @param overrides - Renames already read through
 *   {@link termOverridesSchema}; a term absent keeps its standard forms.
 * @returns The words, frozen; the same object each time for the same
 *   `overrides`.
 */
export function wordsFor(overrides: TermOverrides): Words {
  const known = wordsByOverrides.get(overrides);
  if (known) return known;
  const words = buildWords(overrides);
  wordsByOverrides.set(overrides, words);
  return words;
}

/** The words of an install that renames nothing. */
export const STANDARD_WORDS: Words = wordsFor({});

/** A form a phrase asks for; "count" also shows a number. */
export type TermForm = "one" | "many" | "One" | "Many" | "a" | "A" | "count";

/** A term left open in a phrase, filled in from the words that show it. */
export interface TermRef {
  readonly key: TermKey;
  readonly form: TermForm;
  /** The number a "count" shows; 0 when absent. */
  readonly n?: number;
}

/**
 * The terms a phrase leaves open: `T.one.workOrder`, `T.count(n, "jobCard")`.
 * Frozen.
 */
export const T: WordForms<TermRef> & {
  count(n: number, key: TermKey): TermRef;
} = Object.freeze({
  ...wordForms((form, key) => ({ key, form })),
  count: (n: number, key: TermKey): TermRef => ({ key, form: "count", n }),
});

/** A refusal's wording with its terms left open until it is shown. */
export interface Phrase {
  /** The wording in the standard words, as tests and logs see it. */
  readonly text: string;
  /** The wording in the given words. */
  render(words: Words): string;
}

const staticPhrases = new Map<string, Phrase>();

/**
 * Wording for a refusal that names terms:
 * ``phrase`This ${T.one.workOrder} is closed.` ``. A phrase whose values are
 * all terms, none a count, is static: {@link relabel} finds its text in a
 * plain message. A count, like a string or a number, varies from call to call.
 *
 * @param strings - The template's text.
 * @param values - Terms from {@link T}; strings and numbers show as written.
 * @returns The phrase, its `text` in the standard words.
 */
export function phrase(
  strings: TemplateStringsArray,
  ...values: (TermRef | string | number)[]
): Phrase {
  const render = (words: Words) =>
    interleave(
      strings,
      values.map((value) =>
        typeof value === "object" ? resolve(value, words) : String(value),
      ),
    );
  const built: Phrase = { text: render(STANDARD_WORDS), render };
  if (values.length > 0 && values.every(isStaticValue))
    staticPhrases.set(built.text, built);
  return built;
}

/**
 * A plain message in the given words, for refusals that lost their phrase
 * (a zod message, a ConvexError's data). Only static phrases already built
 * are known: one at module level once its module loads, one inside a
 * function once that line has run. A static phrase whose text holds "; " or
 * a line break is found only as the whole message.
 *
 * @param message - The message, possibly issues joined by "; " or a line
 *   break.
 * @param words - The words to show it in.
 * @returns The message with the whole, or each issue, that equals a static
 *   phrase's text rendered in `words`; every other part unchanged.
 */
export function relabel(message: string, words: Words): string {
  const whole = staticPhrases.get(message);
  if (whole) return whole.render(words);
  return message
    .split(/(; |\n)/)
    .map((part) => staticPhrases.get(part)?.render(words) ?? part)
    .join("");
}

/**
 * Marks wording that never follows a rename (regulatory text, stored
 * reasons, CSV headers) so the term sweep skips it.
 *
 * @param strings - The template's text.
 * @param values - The values, each shown as `String(value)` shows it.
 * @returns The string an untagged template literal would build.
 */
export function fixed(
  strings: TemplateStringsArray,
  ...values: unknown[]
): string {
  return interleave(strings, values.map(String));
}

function buildWords(overrides: TermOverrides): Words {
  const noun = (n: number, key: TermKey) => {
    const term = termOf(overrides, key);
    return n === 1 ? term.one : term.many;
  };
  return Object.freeze({
    ...wordForms((form, key) => RENDER_FORM[form](termOf(overrides, key))),
    noun,
    count: (n: number, key: TermKey) =>
      `${n.toLocaleString("en-US")} ${noun(n, key)}`,
  });
}

function wordForms<V>(
  valueOf: (form: WordForm, key: TermKey) => V,
): WordForms<V> {
  const forms = (form: WordForm) =>
    Object.freeze(mapTerms((key) => valueOf(form, key)));
  return {
    one: forms("one"),
    many: forms("many"),
    One: forms("One"),
    Many: forms("Many"),
    a: forms("a"),
    A: forms("A"),
  };
}

function mapTerms<V>(valueOf: (key: TermKey) => V): Record<TermKey, V> {
  // fromEntries loses the key type; TERM_KEYS names every key exactly once.
  return Object.fromEntries(
    TERM_KEYS.map((key) => [key, valueOf(key)]),
  ) as Record<TermKey, V>;
}

function freezeEach(
  terms: Record<TermKey, TermForms>,
): Readonly<Record<TermKey, TermForms>> {
  Object.values(terms).forEach((term) => Object.freeze(term));
  return Object.freeze(terms);
}

function isStaticValue(value: TermRef | string | number): boolean {
  return typeof value === "object" && value.form !== "count";
}

function termOf(overrides: TermOverrides, key: TermKey): TermForms {
  return overrides[key] ?? STANDARD_TERMS[key];
}

function resolve(ref: TermRef, words: Words): string {
  return ref.form === "count"
    ? words.count(ref.n ?? 0, ref.key)
    : words[ref.form][ref.key];
}

function interleave(
  strings: TemplateStringsArray,
  values: readonly string[],
): string {
  return strings.reduce((text, part, i) => `${text}${values[i - 1]}${part}`);
}

// A word of `key` that another row has, or had as standard: fixed wording
// keeps the standard words, so a swap would make one word name two records.
function takenWord(overrides: TermOverrides, key: TermKey): string | undefined {
  const taken = new Set(
    TERM_KEYS.filter((other) => !shareRow(key, other))
      .flatMap((other) => [
        ...formsOf(termOf(overrides, other)),
        ...formsOf(STANDARD_TERMS[other]),
      ])
      .map(wordKey),
  );
  return formsOf(termOf(overrides, key)).find((word) =>
    taken.has(wordKey(word)),
  );
}

// The key two words share when a reader would take them as one word:
// compatibility forms (full-width letters), case, and hyphens or spaces.
function wordKey(word: string): string {
  return word
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s-]+/g, " ");
}

function formsOf(term: TermForms): string[] {
  return [term.one, term.many];
}

function shareRow(a: TermKey, b: TermKey): boolean {
  return TERM_ROWS.some((row) => row.includes(a) && row.includes(b));
}

// The sound of the first letter (accents aside), digit ("an 8", "an 11") or
// initial ("an MX", "a UPS"). A spelling that hides the sound ("an hour", "a
// unit") needs the article given.
function articleFor(one: string): TermForms["article"] {
  const start = one.normalize("NFD");
  if (/^\p{Lu}{2}/u.test(start))
    return /^[AEFHILMNORSX]/.test(start) ? "an" : "a";
  return /^(?:[aeiou]|8|1[18](?!\d))/i.test(start) ? "an" : "a";
}

function capitalize(text: string): string {
  return text.replace(/^./u, (first) => first.toUpperCase());
}
