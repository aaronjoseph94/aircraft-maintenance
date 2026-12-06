/**
 * Responsibility: Pins the Glossary page's browsing rules: topic counts,
 *   related terms in both directions and match highlighting.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/domain/glossaryExplore.ts, src/domain/glossaryTerms.ts.
 */
import { describe, expect, it } from "vitest";
import { matchSegments, relatedTerms, topicCounts } from "./glossaryExplore";
import { GLOSSARY, GLOSSARY_TOPICS, searchGlossary } from "./glossaryTerms";

const ids = (entries: { id: string }[]) => entries.map((e) => e.id);

describe("topics", () => {
  it("counts each topic in chip order, keeping zeros", () => {
    const counts = topicCounts(GLOSSARY);
    expect(counts.map((c) => c.id)).toEqual(GLOSSARY_TOPICS.map((t) => t.id));
    expect(counts.reduce((n, c) => n + c.count, 0)).toBe(GLOSSARY.length);
    expect(counts.every((c) => c.count > 0)).toBe(true);
    const mel = topicCounts(searchGlossary("minimum equipment"));
    expect(mel.find((c) => c.id === "limits")?.count).toBe(1);
    expect(mel.find((c) => c.id === "people")?.count).toBe(0);
  });
});

describe("relatedTerms", () => {
  it("lists the terms a definition links to first, then those linking to it", () => {
    // IA links to A&P and the annual; the annual's definition links back.
    expect(ids(relatedTerms("ia"))).toEqual(["a-and-p", "annual"]);
    // Overdue links to inspection, AD and grounded; grounded links back too.
    expect(ids(relatedTerms("overdue"))).toEqual([
      "inspection",
      "ad",
      "grounded",
    ]);
  });

  it("finds terms that link to a term with no links of its own", () => {
    expect(ids(relatedTerms("faa"))).toEqual([
      "a-and-p",
      "ad",
      "status-record",
    ]);
  });

  it("never lists a term as related to itself", () => {
    for (const e of GLOSSARY)
      expect(ids(relatedTerms(e.id))).not.toContain(e.id);
  });
});

describe("matchSegments", () => {
  it("marks every match, ignoring case and keeping the text's own case", () => {
    expect(matchSegments("Hobbs hours, hobbs", " HOBBS ")).toEqual([
      { text: "Hobbs", hit: true },
      { text: " hours, ", hit: false },
      { text: "hobbs", hit: true },
    ]);
  });

  it("returns the text unmarked for an empty query, and nothing for no text", () => {
    expect(matchSegments("MEL", "  ")).toEqual([{ text: "MEL", hit: false }]);
    expect(matchSegments("", "mel")).toEqual([]);
  });

  it("joins back to the text it was given", () => {
    const text = "An overdue inspection makes the aircraft grounded.";
    const joined = matchSegments(text, "o")
      .map((s) => s.text)
      .join("");
    expect(joined).toBe(text);
  });
});
