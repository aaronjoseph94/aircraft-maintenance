/**
 * Responsibility: Pins the plain-language glossary: complete, unique, short
 *   entries with a known topic whose links resolve, and its search, grouping
 *   and link parsing.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/domain/glossaryTerms.ts, src/domain/productIdentity.ts.
 */
import { describe, expect, it } from "vitest";
import {
  GLOSSARY,
  GLOSSARY_TOPICS,
  definitionParts,
  glossaryAnchor,
  glossaryEntry,
  groupByLetter,
  plainDefinition,
  searchGlossary,
  termFromAnchor,
} from "./glossaryTerms";
import { PRODUCT_NAME } from "./productIdentity";

// One or two sentences, as the term tips promise a lay reader.
const MAX_SENTENCES = 2;
// The definitions that speak of the app itself.
const APP_DEFINITIONS = 7;
// Terms the Glossary page no longer lists: the product's roles and screens
// explain themselves where they appear, and no term tip or definition links
// to them. GLOSSARY.md still defines the domain terms for developers.
const REMOVED_TERMS = [
  "administrator-system",
  "alert",
  "board-member",
  "board-view",
  "demo-mode",
  "pilot",
];
// The terms the owner named for the term tips.
const REQUIRED = [
  "MEL",
  "TSO",
  "IA",
  "A&P",
  "AD",
  "ELT",
  "Hobbs",
  "Tach",
  "Annual inspection",
  "100-hour inspection",
  "Deferral",
  "Airworthy",
  "Grounded",
  "Due soon",
  "Held for review",
];

describe("glossary entries", () => {
  it("each has a term and a plain definition of one or two sentences", () => {
    for (const e of GLOSSARY) {
      expect(e.term.trim(), e.id).not.toBe("");
      const text = plainDefinition(e.definition).trim();
      expect(text, e.id).not.toBe("");
      expect(
        text.split(/[.!?](?:\s|$)/).filter(Boolean).length,
        e.id,
      ).toBeLessThanOrEqual(MAX_SENTENCES);
    }
  });

  it("gives each entry one of the Glossary page's topics", () => {
    const known = new Set<string>(GLOSSARY_TOPICS.map((t) => t.id));
    expect(
      GLOSSARY.filter((e) => !known.has(e.topic)).map((e) => e.id),
    ).toEqual([]);
  });

  it("has no duplicate terms, ignoring case", () => {
    const terms = GLOSSARY.map((e) => e.term.toLowerCase());
    expect(new Set(terms).size).toBe(terms.length);
  });

  it("links only to entries that exist", () => {
    for (const e of GLOSSARY) {
      const raw = [...e.definition.matchAll(/\]\(([^)]+)\)/g)].length;
      const linked = definitionParts(e.definition).filter((p) => p.link);
      expect(linked.length, e.id).toBe(raw);
    }
  });

  it("covers the terms named for the term tips", () => {
    const terms = new Set(GLOSSARY.map((e) => e.term));
    expect(REQUIRED.filter((t) => !terms.has(t))).toEqual([]);
  });

  it("leaves out the role and screen terms no tip or definition links to", () => {
    const ids = new Set(GLOSSARY.map((e) => e.id));
    for (const removed of REMOVED_TERMS)
      expect(ids, removed).not.toContain(removed);
  });

  it("explains flight tracking and its budget", () => {
    const terms = new Set(GLOSSARY.map((e) => e.term));
    expect(terms).toContain("Flight tracking");
    expect(terms).toContain("Tracking budget");
  });

  it("explains AI tool connections and links MCP to their token", () => {
    const mcp = glossaryEntry("mcp");
    expect(mcp.term).toBe("MCP");
    expect(definitionParts(mcp.definition).filter((p) => p.link)).toEqual([
      { text: "personal access token", link: "personal-access-token" },
    ]);
    expect(glossaryEntry("personal-access-token").term).toBe(
      "Personal access token",
    );
  });

  it("calls the product 'the app', so no install shows another product's name", () => {
    const naming = GLOSSARY.filter((e) => /\bthe app\b/i.test(e.definition));
    expect(naming.map((e) => e.id)).toHaveLength(APP_DEFINITIONS);
    expect(glossaryEntry("ad").definition).toContain(
      "The app tracks which ADs apply",
    );
    expect(glossaryEntry("tso").definition).toContain(
      "in the app it always means time since overhaul",
    );
    for (const e of GLOSSARY)
      expect(e.definition, e.id).not.toContain(PRODUCT_NAME);
  });

  it("is in A to Z order with numbers first", () => {
    expect(GLOSSARY[0].term).toBe("100-hour inspection");
    const letters = groupByLetter(GLOSSARY).map((g) => g.letter);
    expect(letters[0]).toBe("#");
    expect(letters.slice(1)).toEqual([...letters.slice(1)].sort());
    expect(new Set(letters).size).toBe(letters.length);
  });
});

describe("definitionParts", () => {
  it("splits text and links in order", () => {
    expect(definitionParts("Under the [MEL](mel), see [AD](ad).")).toEqual([
      { text: "Under the " },
      { text: "MEL", link: "mel" },
      { text: ", see " },
      { text: "AD", link: "ad" },
      { text: "." },
    ]);
  });

  it("keeps a link to an unknown id as plain text", () => {
    expect(definitionParts("[x](nope)")).toEqual([{ text: "x" }]);
  });
});

describe("searchGlossary", () => {
  it("matches the long form and definition, ignoring case", () => {
    expect(searchGlossary("minimum equipment").map((e) => e.id)).toContain(
      "mel",
    );
    expect(searchGlossary("  RESCUERS ").map((e) => e.id)).toEqual(["elt"]);
  });

  it("returns every entry for an empty query", () => {
    expect(searchGlossary(" ")).toHaveLength(GLOSSARY.length);
  });
});

describe("lookups", () => {
  it("names an entry's anchor after its id", () => {
    expect(glossaryAnchor("mel")).toBe("term-mel");
    expect(glossaryEntry("tso").longForm).toBe("Time since overhaul");
  });

  it("reads a term back from its anchor, and nothing else", () => {
    expect(termFromAnchor("term-a-and-p")).toBe("a-and-p");
    expect(termFromAnchor("term-nope")).toBeUndefined();
    expect(termFromAnchor("glossary-letter-A")).toBeUndefined();
  });
});
