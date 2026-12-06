/**
 * Responsibility: The Glossary page's browsing rules: topic counts, related
 *   terms, and search-match highlighting.
 * Layer: Domain. Pure functions over the static glossary; no I/O, no React.
 * Dependencies: src/domain/glossaryTerms.ts.
 */
import {
  GLOSSARY,
  GLOSSARY_TOPICS,
  definitionParts,
  glossaryEntry,
  type GlossaryEntry,
  type GlossaryTopic,
  type TermId,
} from "./glossaryTerms";

/** A topic chip: its id, label and how many of the given entries it holds. */
export type TopicCount = { id: GlossaryTopic; label: string; count: number };

/** A run of text, with `hit` set where it matches the search. */
export type MatchSegment = { text: string; hit: boolean };

/**
 * Counts the entries under each topic, for the topic chips.
 *
 * @param entries - The entries to count, such as the search's matches.
 * @returns One count per topic in {@link GLOSSARY_TOPICS} order, zeros kept.
 */
export function topicCounts(entries: readonly GlossaryEntry[]): TopicCount[] {
  return GLOSSARY_TOPICS.map(({ id, label }) => ({
    id,
    label,
    count: entries.filter((e) => e.topic === id).length,
  }));
}

/**
 * The entries connected to a term by a definition link, in either direction.
 *
 * @param id - The term.
 * @returns The terms its definition links to, in the order they appear, then
 *   the terms whose definitions link to it, in glossary order; each once,
 *   never the term itself.
 */
export function relatedTerms(id: TermId): GlossaryEntry[] {
  const linkedFrom = GLOSSARY.filter((e) => LINKS.get(e.id)?.includes(id));
  const ids = new Set([
    ...(LINKS.get(id) ?? []),
    ...linkedFrom.map((e) => e.id),
  ]);
  ids.delete(id);
  return [...ids].map(glossaryEntry);
}

/**
 * Splits text into runs that match the search and runs that do not, so the
 * page can mark each match.
 *
 * @param text - Text as shown, such as a term or a run of a definition.
 * @param query - Typed text; case and surrounding spaces are ignored, as in
 *   searchGlossary.
 * @returns The runs in order, joining back to `text`; a single unmarked run
 *   for an empty query, and none for empty text.
 */
export function matchSegments(text: string, query: string): MatchSegment[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return text ? [{ text, hit: false }] : [];
  const haystack = text.toLowerCase();
  const segments: MatchSegment[] = [];
  let from = 0;
  for (let at = haystack.indexOf(needle); at >= 0;) {
    if (at > from) segments.push({ text: text.slice(from, at), hit: false });
    from = at + needle.length;
    segments.push({ text: text.slice(at, from), hit: true });
    at = haystack.indexOf(needle, from);
  }
  if (from < text.length) segments.push({ text: text.slice(from), hit: false });
  return segments;
}

// Each entry's outgoing links, parsed once: every card on the Glossary page
// asks for its related terms on each render, such as each search keystroke.
const LINKS = new Map(GLOSSARY.map((e) => [e.id, linksOf(e)]));

function linksOf(entry: GlossaryEntry): TermId[] {
  return definitionParts(entry.definition).flatMap((p) =>
    p.link ? [p.link] : [],
  );
}
