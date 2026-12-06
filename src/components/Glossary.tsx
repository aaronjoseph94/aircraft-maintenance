/**
 * Responsibility: The Glossary page: every term in plain words, with search,
 *   topic filters, an A to Z bar and cards that open.
 * Layer: UI. React screen over the domain glossary; no workspace data.
 * Dependencies: react, @tanstack/react-router, src/domain/glossaryTerms.ts,
 *   src/domain/glossaryExplore.ts, ./GlossaryCards, ./design,
 *   src/styles/screens/glossary.css.
 *
 * For readers outside aviation: board members, owners, office staff and
 * partners. Every signed-in role reaches it, and it needs no connection.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useRouterState } from "@tanstack/react-router";
import {
  glossaryAnchor,
  groupByLetter,
  searchGlossary,
  termFromAnchor,
  type GlossaryTopic,
  type LetterGroup,
  type TermId,
} from "../domain/glossaryTerms";
import { topicCounts, type TopicCount } from "../domain/glossaryExplore";
import { LetterSection, TermGrid, type CardView } from "./GlossaryCards";
import { EmptyState, PageHeader, SearchField } from "./design";
import "../styles/screens/glossary.css";

/**
 * The Glossary page. Opening it at `#term-<id>` clears the search and topic,
 * opens that term's card, glides to it, focuses it and highlights it.
 *
 * @returns The page: search, topics, letter bar and the term cards. A search
 *   or topic shows only the matching cards.
 */
export function GlossaryPage() {
  const glossary = useGlossary();
  return (
    <div className="glossary">
      <PageHeader
        eyebrow="HELP"
        title="Glossary"
        description="Aviation terms in plain words."
      />
      <div className="glossary-tools">
        <SearchField
          label="Search terms"
          value={glossary.query}
          onChange={glossary.setQuery}
        />
        <p className="glossary-count" role="status">
          {glossary.shown === 1 ? "1 term" : `${glossary.shown} terms`}
        </p>
      </div>
      <TopicChips
        counts={glossary.counts}
        total={glossary.total}
        topic={glossary.topic}
        onChange={glossary.setTopic}
      />
      <TermList
        groups={glossary.groups}
        filtered={glossary.filtered}
        view={glossary.view}
        onClear={glossary.clear}
      />
      <p className="glossary-sr" role="status">
        {glossary.message}
      </p>
    </div>
  );
}

// The page's state: search, topic, open cards and the status message, and
// what they leave on screen.
function useGlossary() {
  const [query, setQuery] = useState("");
  const [topic, setTopic] = useState<GlossaryTopic>();
  const [open, setOpen] = useState<ReadonlySet<TermId>>(() => new Set());
  const [message, setMessage] = useState("");
  const clear = () => {
    setQuery("");
    setTopic(undefined);
  };
  const target = useTermTarget((id) => {
    clear();
    setOpen((ids) => new Set(ids).add(id));
  });
  const matches = searchGlossary(query);
  const shown = topic ? matches.filter((e) => e.topic === topic) : matches;
  const view: CardView = {
    query,
    open,
    target,
    toggle: (id) => setOpen((ids) => toggled(ids, id)),
    announce: setMessage,
  };
  return {
    query,
    setQuery,
    topic,
    setTopic,
    message,
    view,
    clear,
    counts: topicCounts(matches),
    total: matches.length,
    shown: shown.length,
    filtered: Boolean(query.trim() || topic),
    groups: groupByLetter(shown),
  };
}

// The whole glossary reads A to Z under letter headings; a search or topic
// leaves few terms, so they share one grid instead of a heading each.
function TermList({
  groups,
  filtered,
  view,
  onClear,
}: {
  groups: LetterGroup[];
  filtered: boolean;
  view: CardView;
  onClear: () => void;
}) {
  const current = useCurrentLetter(groups);
  if (!groups.length) return <NoMatches onClear={onClear} />;
  if (filtered)
    return (
      <div className="glossary-list glossary-results">
        <TermGrid entries={groups.flatMap((g) => g.entries)} view={view} />
      </div>
    );
  return (
    <>
      <LetterBar groups={groups} current={current} />
      <div className="glossary-list">
        {groups.map((g) => (
          <LetterSection
            key={g.letter}
            group={g}
            headingId={letterHeadingId(g.letter)}
            view={view}
          />
        ))}
      </div>
    </>
  );
}

function TopicChips({
  counts,
  total,
  topic,
  onChange,
}: {
  counts: TopicCount[];
  total: number;
  topic: GlossaryTopic | undefined;
  onChange: (topic: GlossaryTopic | undefined) => void;
}) {
  return (
    <div
      className="glossary-topics ds-strip"
      role="group"
      aria-label="Filter by topic"
    >
      <TopicChip
        count={total}
        pressed={!topic}
        onClick={() => onChange(undefined)}
      >
        All topics
      </TopicChip>
      {counts.map((c) => (
        <TopicChip
          key={c.id}
          count={c.count}
          pressed={topic === c.id}
          // A chosen topic stays clickable at zero, so it can be cleared.
          disabled={c.count === 0 && topic !== c.id}
          onClick={() => onChange(topic === c.id ? undefined : c.id)}
        >
          {c.label}
        </TopicChip>
      ))}
    </div>
  );
}

function TopicChip({
  count,
  pressed,
  disabled = false,
  onClick,
  children,
}: {
  count: number;
  pressed: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className="glossary-topic-chip press"
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
      <span className="glossary-topic-count">
        {count}
        <span className="glossary-sr"> terms</span>
      </span>
    </button>
  );
}

// Every letter keeps its place so the bar never reflows; a letter with no
// shown terms is drawn faded and is not a link.
function LetterBar({
  groups,
  current,
}: {
  groups: LetterGroup[];
  current: string | undefined;
}) {
  const bar = useRef<HTMLElement>(null);
  const present = new Set(groups.map((g) => g.letter));
  useEffect(() => keepCurrentInView(bar.current), [current]);
  return (
    <nav ref={bar} className="glossary-letters" aria-label="Jump to letter">
      {ALPHABET.map((letter) =>
        present.has(letter) ? (
          <a
            key={letter}
            href={`#${letterHeadingId(letter)}`}
            aria-label={letter === "#" ? "Numbers" : letter}
            aria-current={letter === current ? "location" : undefined}
          >
            {letter}
          </a>
        ) : (
          <span key={letter} className="off" aria-hidden="true">
            {letter}
          </span>
        ),
      )}
    </nav>
  );
}

function NoMatches({ onClear }: { onClear: () => void }) {
  return (
    <EmptyState
      title="No matching terms"
      action={
        <button type="button" className="button" onClick={onClear}>
          Show every term
        </button>
      }
    >
      Try a shorter word or another topic.
    </EmptyState>
  );
}

// Follows the address's #term-<id>: when the term changes, clears the search
// and topic so it is listed and opens its card, then glides to it and moves
// focus there, for keyboard and screen reader users arriving from a term tip.
function useTermTarget(onArrive: (id: TermId) => void) {
  const hash = useRouterState({ select: (r) => r.location.hash });
  const target = termFromAnchor(hash.replace(/^#/, ""));
  const [seen, setSeen] = useState<string>();
  if (hash !== seen) {
    setSeen(hash);
    if (target) onArrive(target);
  }
  useEffect(() => {
    if (!target) return;
    requestAnimationFrame(() => glideTo(target));
  }, [target, hash]);
  return target;
}

// The letter whose section crosses a band just under the sticky bars.
function useCurrentLetter(groups: LetterGroup[]) {
  const [current, setCurrent] = useState<string>();
  const letters = groups.map((g) => g.letter).join("");
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    const sections = [
      ...document.querySelectorAll<HTMLElement>(".glossary-group"),
    ];
    const crossing = new Set<Element>();
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((e) => trackCrossing(crossing, e));
        const first = sections.find((s) => crossing.has(s));
        if (first) setCurrent(first.dataset.letter);
      },
      { rootMargin: CURRENT_LETTER_BAND },
    );
    sections.forEach((s) => observer.observe(s));
    return () => observer.disconnect();
  }, [letters]);
  return current;
}

function trackCrossing(crossing: Set<Element>, e: IntersectionObserverEntry) {
  if (e.isIntersecting) crossing.add(e.target);
  else crossing.delete(e.target);
}

// On a phone the letters scroll sideways; keep the current one in sight.
function keepCurrentInView(bar: HTMLElement | null) {
  const link = bar?.querySelector<HTMLElement>("[aria-current]");
  if (!bar || !link || bar.scrollWidth <= bar.clientWidth) return;
  const left = link.offsetLeft - (bar.clientWidth - link.offsetWidth) / 2;
  bar.scrollTo({ left, behavior: scrollBehavior() });
}

function glideTo(id: TermId) {
  const el = document.getElementById(glossaryAnchor(id));
  el?.scrollIntoView({ block: "center", behavior: scrollBehavior() });
  el?.focus({ preventScroll: true });
}

function scrollBehavior(): ScrollBehavior {
  return window.matchMedia?.(REDUCED_MOTION).matches ? "auto" : "smooth";
}

function toggled(ids: ReadonlySet<TermId>, id: TermId) {
  const next = new Set(ids);
  if (!next.delete(id)) next.add(id);
  return next;
}

// "#" is not valid in an id's link target; numbers get their own word.
function letterHeadingId(letter: string) {
  return LETTER_PREFIX + (letter === "#" ? "numbers" : letter);
}

const LETTER_PREFIX = "glossary-letter-";
const ALPHABET = ["#", ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];
const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";
// Below the top bar and the letter bar, and down to 45% of the window, so a
// letter becomes current as its heading passes under the bars.
const CURRENT_LETTER_BAND = "-140px 0px -55% 0px";
