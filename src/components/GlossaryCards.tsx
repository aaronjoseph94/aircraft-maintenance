/**
 * Responsibility: The Glossary page's cards: a letter's grid of term cards
 *   that open in place, related-term chips and copy link.
 * Layer: UI. Presentational React over the domain glossary; no workspace data.
 * Dependencies: react, @tanstack/react-router, @phosphor-icons/react,
 *   src/domain/glossaryTerms.ts, src/domain/glossaryExplore.ts.
 */
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { Link } from "@tanstack/react-router";
import { CaretDown, Check, LinkSimple } from "@phosphor-icons/react";
import {
  GLOSSARY_TOPICS,
  definitionParts,
  glossaryAnchor,
  type GlossaryEntry,
  type LetterGroup,
  type TermId,
} from "../domain/glossaryTerms";
import { matchSegments, relatedTerms } from "../domain/glossaryExplore";

/** What every term card needs to know about the page around it. */
export type CardView = {
  /** The search text, whose matches are marked. */
  query: string;
  /** The cards open now. */
  open: ReadonlySet<TermId>;
  /** The term the address names, highlighted. */
  target: TermId | undefined;
  /** Opens a closed card and closes an open one. */
  toggle: (id: TermId) => void;
  /** Says a short message in the page's polite status line. */
  announce: (message: string) => void;
};

/**
 * Term cards in a responsive grid, opening in place.
 *
 * @param props.entries - The cards, in the order given.
 */
export function TermGrid({
  entries,
  view,
}: {
  entries: readonly GlossaryEntry[];
  view: CardView;
}) {
  return (
    <dl className="glossary-grid">
      {entries.map((entry, i) => (
        <TermCard key={entry.id} entry={entry} index={i} view={view} />
      ))}
    </dl>
  );
}

/**
 * A letter's heading and its grid of term cards.
 *
 * @param props.headingId - The heading's id, the letter bar's link target.
 */
export function LetterSection({
  group,
  headingId,
  view,
}: {
  group: LetterGroup;
  headingId: string;
  view: CardView;
}) {
  return (
    <section
      className="glossary-group"
      aria-labelledby={headingId}
      data-letter={group.letter}
    >
      <h2 id={headingId} tabIndex={-1}>
        {group.letter === "#" ? "Numbers" : group.letter}
      </h2>
      <TermGrid entries={group.entries} view={view} />
    </section>
  );
}

function TermCard({
  entry,
  index,
  view,
}: {
  entry: GlossaryEntry;
  index: number;
  view: CardView;
}) {
  const open = view.open.has(entry.id);
  const panelId = `${glossaryAnchor(entry.id)}-more`;
  const className =
    "glossary-term lift" +
    (open ? " open" : "") +
    (view.target === entry.id ? " target" : "");
  return (
    <div
      className={className}
      style={{ "--i": Math.min(index, MAX_STAGGER) } as CSSProperties}
    >
      <dt>
        <TermToggle entry={entry} open={open} panelId={panelId} view={view} />
      </dt>
      <dd>
        <p className="glossary-def">
          <Definition text={entry.definition} query={view.query} />
        </p>
        <div className="glossary-more" id={panelId} inert={!open}>
          <CardDetails entry={entry} announce={view.announce} />
        </div>
      </dd>
    </div>
  );
}

function TermToggle({
  entry,
  open,
  panelId,
  view,
}: {
  entry: GlossaryEntry;
  open: boolean;
  panelId: string;
  view: CardView;
}) {
  return (
    <button
      type="button"
      id={glossaryAnchor(entry.id)}
      className="glossary-toggle"
      aria-expanded={open}
      aria-controls={panelId}
      onClick={() => view.toggle(entry.id)}
      onKeyDown={moveBetweenCards}
    >
      <span className="glossary-name">
        <Marked text={entry.term} query={view.query} />
      </span>
      {entry.longForm && (
        <span className="glossary-long">
          <Marked text={entry.longForm} query={view.query} />
        </span>
      )}
      <span className="glossary-caret" aria-hidden="true">
        <CaretDown size={16} />
      </span>
    </button>
  );
}

function CardDetails({
  entry,
  announce,
}: {
  entry: GlossaryEntry;
  announce: CardView["announce"];
}) {
  return (
    <div className="glossary-more-inner">
      <RelatedChips entry={entry} className="glossary-related" />
      <div className="glossary-card-foot">
        <span className="glossary-topic">{topicLabel(entry)}</span>
        <CopyLink entry={entry} announce={announce} />
      </div>
    </div>
  );
}

// Each chip opens its term through the address, as a definition link does.
function RelatedChips({
  entry,
  className,
}: {
  entry: GlossaryEntry;
  className: string;
}) {
  const related = relatedTerms(entry.id);
  if (!related.length) return null;
  return (
    <div className={className}>
      <p className="glossary-related-label">Related terms</p>
      <ul>
        {related.map((r) => (
          <li key={r.id}>
            <TermLink id={r.id} className="glossary-chip">
              {r.term}
            </TermLink>
          </li>
        ))}
      </ul>
    </div>
  );
}

// The clipboard needs a secure page and the user's permission; where either
// is missing the link is shown selected instead, so it can still be copied.
function CopyLink({
  entry,
  announce,
}: {
  entry: GlossaryEntry;
  announce: CardView["announce"];
}) {
  const [state, setState] = useState<"idle" | "copied" | "manual">("idle");
  const url = `${window.location.origin}/glossary#${glossaryAnchor(entry.id)}`;
  useEffect(() => {
    if (state !== "copied") return;
    const timer = window.setTimeout(() => setState("idle"), COPIED_MS);
    return () => window.clearTimeout(timer);
  }, [state]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setState("copied");
      announce(`Link to ${entry.term} copied.`);
    } catch {
      setState("manual");
      announce(
        `Copying is not available here. Select the link to ${entry.term} to copy it.`,
      );
    }
  }
  if (state === "manual") return <ManualLink url={url} label={entry.term} />;
  const Icon = state === "copied" ? Check : LinkSimple;
  return (
    <button type="button" className="glossary-copy press" onClick={copy}>
      <Icon size={16} aria-hidden="true" />
      {state === "copied" ? "Link copied" : "Copy link"}
    </button>
  );
}

function ManualLink({ url, label }: { url: string; label: string }) {
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => field.current?.select(), []);
  return (
    <input
      ref={field}
      className="glossary-manual"
      readOnly
      value={url}
      aria-label={`Link to ${label}`}
      onFocus={(e) => e.currentTarget.select()}
    />
  );
}

function Definition({ text, query }: { text: string; query: string }) {
  return definitionParts(text).map((part, i) =>
    part.link ? (
      <TermLink key={i} id={part.link}>
        <Marked text={part.text} query={query} />
      </TermLink>
    ) : (
      <Marked key={i} text={part.text} query={query} />
    ),
  );
}

// Every link here points at this page, so only one naming the term in the
// address counts as current; otherwise each would claim aria-current="page".
function TermLink({
  id,
  className,
  children,
}: {
  id: TermId;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Link
      to="/glossary"
      hash={glossaryAnchor(id)}
      activeOptions={{ includeHash: true }}
      className={className}
    >
      {children}
    </Link>
  );
}

function Marked({ text, query }: { text: string; query: string }) {
  return matchSegments(text, query).map((s, i) =>
    s.hit ? <mark key={i}>{s.text}</mark> : s.text,
  );
}

// Arrow keys move between cards in reading order; Home and End go to the
// first and last card on the page.
function moveBetweenCards(event: KeyboardEvent<HTMLButtonElement>) {
  const step = CARD_STEPS[event.key];
  const list = event.currentTarget.closest(".glossary-list");
  if (step === undefined || !list) return;
  const cards = [...list.querySelectorAll<HTMLElement>(".glossary-toggle")];
  const at = cards.indexOf(event.currentTarget) + step;
  event.preventDefault();
  cards[Math.min(Math.max(at, 0), cards.length - 1)].focus();
}

function topicLabel(entry: GlossaryEntry) {
  return GLOSSARY_TOPICS.find((t) => t.id === entry.topic)?.label;
}

// Cards further down a letter enter together, so a long letter never waits.
const MAX_STAGGER = 6;
// Long enough to read "Link copied" before the button returns.
const COPIED_MS = 2000;
const CARD_STEPS: Partial<Record<string, number>> = {
  ArrowRight: 1,
  ArrowDown: 1,
  ArrowLeft: -1,
  ArrowUp: -1,
  Home: -Infinity,
  End: Infinity,
};
