/**
 * Responsibility: The top bar's Ask AI button and the sidebar it opens: an
 *   instant search of the loaded records, and a question sent to Ask AI where
 *   asking is on offer.
 * Layer: UI. Reads the workspace snapshot; a question leaves the device only
 *   through the workspace backend, only from the Ask AI button.
 * Dependencies: react, react-dom, @tanstack/react-router,
 *   @phosphor-icons/react, src/data/store.ts (useWorkspace), src/domain
 *   (assistantCap, assistantSettings, programs, workspaceSearch),
 *   ./askAiFlow, ./askAiModal, ./askAiOffer, ./askAiOpen, ./design,
 *   ./shellData, src/styles/askAi.css.
 *
 * Search runs on the device over the snapshot the server already scoped, so
 * it works offline and in the demo, and never calls the backend. Typing and
 * Enter only search: one field serves a search on the device and a question
 * that leaves it, so a search habit must not send a record question out. The
 * question, the answer and the search live in component state and end when
 * the sidebar closes. Where the page makes room beside it (1200px and up) it
 * is not modal and people work beside it; where it covers the page it is
 * modal (./askAiModal).
 */
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { Link } from "@tanstack/react-router";
import { ChatCircleDots } from "@phosphor-icons/react";
import { useWorkspace } from "../data/store";
import { ASSISTANT_NEAR_CAP_FRACTION } from "../domain/assistantCap";
import {
  ASSISTANT_QUESTION_MAX_LENGTH,
  ASSISTANT_UNAVAILABLE_MESSAGE,
  type AssistantAnswer,
  type AssistantAvailability,
} from "../domain/assistantSettings";
import { programPermission } from "../domain/programs";
import {
  MIN_SEARCH_LENGTH,
  SEARCH_KIND_LABELS,
  searchWorkspace,
  type SearchHit,
} from "../domain/workspaceSearch";
import {
  answerParagraphs,
  createAsker,
  type Asker,
  type Reply,
} from "./askAiFlow";
import { useSidebarModal } from "./askAiModal";
import { AskAIContext, useAskAIControl, useAskAIState } from "./askAiOpen";
import {
  askOffer,
  disclosureText,
  needsAvailability,
  type AskOffer,
} from "./askAiOffer";
import { NoticeBar, RoundButton, SearchField, useBreakpoint } from "./design";
import { isOwnerView } from "../domain/ownerView";
import "../styles/askAi.css";

const ICON_SIZE = 22;
// Enough to scan without scrolling far; Ask AI covers the rest.
const RESULT_LIMIT = 12;
const PERCENT = 100;
const NEAR_CAP_NOTE = `This month's Ask AI budget is over ${Math.round(ASSISTANT_NEAR_CAP_FRACTION * PERCENT)}% used; a system administrator can raise it in Settings → System.`;

/**
 * Holds whether the Ask AI sidebar is open, and renders it, above the shell's
 * top bars. The shell swaps its desktop bar for its phone bar when the window
 * crosses 760px; the sidebar, and what has been typed in it, outlasts the
 * swap.
 *
 * @param props.children - The shell, whose top bars hold an `AskAIButton`.
 * @returns The children and, while open, the sidebar rendered on the page
 *   body. Closing returns focus to the button that is on screen.
 */
export function AskAIHost({ children }: { children: ReactNode }) {
  const control = useAskAIState();
  return (
    <AskAIContext.Provider value={control}>
      {children}
      {/* On the body: the top bar contains its layout, so a fixed child
          would be placed inside the bar rather than the window. */}
      {control.open &&
        createPortal(
          <AskAIPanel
            id={control.sidebarId}
            onClose={control.close}
            opener={control.opener}
          />,
          document.body,
        )}
    </AskAIContext.Provider>
  );
}

/**
 * The Ask AI button for the top bar, beside the alerts bell. It opens the
 * sidebar and, while it is open, closes it at every width at which the bar is
 * in view.
 *
 * @returns The button, for every signed-in person.
 * @throws {Error} "The Ask AI button must be inside an Ask AI host." outside
 *   an `AskAIHost`.
 */
export function AskAIButton() {
  const { open, sidebarId, toggle, setOpener } = useAskAIControl();
  return (
    <button
      ref={setOpener}
      type="button"
      className="icon-button ask-ai-button"
      aria-label="Ask AI"
      aria-expanded={open}
      aria-controls={open ? sidebarId : undefined}
      onClick={toggle}
    >
      <AskAIIcon />
    </button>
  );
}

/**
 * The Ask AI sidebar: results of the loaded records as the user types, each
 * linking to its screen, and, where it is on offer, an Ask AI button for a
 * written answer. A dialog docked to the right, beside the page from 1200px
 * wide and modal over it below that; on a phone it fills the screen.
 *
 * @param props.id - The element id the top-bar button controls.
 * @param props.onClose - Closes it: the close button, Escape inside it, and
 *   where it is modal a followed result, which it would otherwise cover.
 * @param props.opener - The top-bar button that opened it, whose bar stays
 *   live beside it where the sidebar does not cover the bar.
 * @returns The sidebar. Questions and answers are not kept once it closes.
 */
export function AskAIPanel({
  id,
  onClose,
  opener = null,
}: {
  id?: string;
  onClose: () => void;
  opener?: HTMLElement | null;
}) {
  const panel = useSidebarKeys(onClose);
  const phone = useBreakpoint() === "phone";
  // A phone's sheet covers the bar, so it is shut out with the page.
  const bar = phone ? null : (opener?.closest("header") ?? null);
  const modal = useSidebarModal(panel, onClose, bar);
  const titleId = useId();
  // One body child holds the sidebar and its scrim, so the page is shut out
  // around both and the scrim stays pressable.
  return (
    <div className="ask-ai-layer">
      {modal && <Scrim onClose={onClose} />}
      <section
        ref={panel}
        id={id}
        className="ask-ai"
        role="dialog"
        aria-modal={modal}
        aria-labelledby={titleId}
      >
        <PanelHeader titleId={titleId} onClose={onClose} />
        <AskAIBody onFollow={modal ? onClose : undefined} />
      </section>
    </div>
  );
}

function PanelHeader({
  titleId,
  onClose,
}: {
  titleId: string;
  onClose: () => void;
}) {
  return (
    <header className="ask-ai-header">
      <div>
        <h2 id={titleId}>Ask AI</h2>
        <p>
          Search your records, or ask a question about the app or your records.
        </p>
      </div>
      <RoundButton label="Close Ask AI" onClick={onClose} />
    </header>
  );
}

// Dims the page the sidebar covers, and closes it when pressed: a pointer
// shortcut for the close button. It is no control (no role, no tab stop) and
// is hidden from assistive technology, so the sidebar stays the one dialog;
// Escape and the close button are the keyboard's way out.
function Scrim({ onClose }: { onClose: () => void }) {
  return <div className="ask-ai-scrim" aria-hidden="true" onClick={onClose} />;
}

// Focuses the search once, on open, and closes on Escape pressed inside the
// sidebar; beside the page, Escape elsewhere belongs to the page. Where the
// sidebar is modal, askAiModal closes it on Escape wherever focus is, except
// on the live top bar and in a menu or dialog it opened. The listener reads
// the latest onClose through a ref, so a re-render never steals focus back.
function useSidebarKeys(onClose: () => void) {
  const panel = useRef<HTMLElement>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);
  useEffect(() => {
    const element = panel.current;
    if (!element) return;
    element.querySelector("input")?.focus();
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      onCloseRef.current();
    }
    element.addEventListener("keydown", closeOnEscape);
    return () => element.removeEventListener("keydown", closeOnEscape);
  }, []);
  return panel;
}

function AskAIIcon() {
  return (
    <ChatCircleDots size={ICON_SIZE} weight="regular" aria-hidden="true" />
  );
}

function AskAIBody({ onFollow }: { onFollow?: () => void }) {
  const snapshot = useWorkspace((x) => x.snapshot);
  const [query, setQuery] = useState("");
  const offer = useAskOffer();
  const { reply, ask } = useAsker();
  const results = useRef<HTMLUListElement>(null);
  const hits = useMemo(
    () => (snapshot ? searchWorkspace(snapshot, query) : []),
    [snapshot, query],
  );
  return (
    <div className="ask-ai-body">
      <AskForm
        query={query}
        onQuery={setQuery}
        offered={offer.kind === "ask"}
        asking={reply.state === "asking"}
        ask={ask}
        results={results}
      />
      <AskNote offer={offer} />
      <AnswerView reply={reply} />
      <SearchResults
        query={query}
        hits={hits}
        suggestAsk={offer.kind === "ask" && reply.state === "idle"}
        onFollow={onFollow}
        listRef={results}
      />
    </div>
  );
}

// Enter submits this form, which only moves to the results: the Ask AI button
// is type="button", so it is the one way to send a question.
function AskForm(props: {
  query: string;
  onQuery: (query: string) => void;
  offered: boolean;
  asking: boolean;
  ask: (question: string) => void;
  results: React.RefObject<HTMLUListElement | null>;
}) {
  const { query, onQuery, offered, asking, ask, results } = props;
  return (
    <form
      className="ask-ai-form"
      onSubmit={(event) => {
        event.preventDefault();
        results.current?.querySelector("a")?.focus();
      }}
    >
      <SearchField
        label="Search or ask a question"
        value={query}
        onChange={(text) =>
          onQuery(text.slice(0, ASSISTANT_QUESTION_MAX_LENGTH))
        }
      />
      {offered && (
        <button
          type="button"
          className="button primary"
          disabled={!query.trim() || asking}
          onClick={() => void ask(query)}
        >
          <AskAIIcon />
          {asking ? "Asking…" : "Ask AI"}
        </button>
      )}
    </form>
  );
}

// What the device knows about asking decides the button. Whether Ask AI is on
// is the server's answer; until it arrives, or if it fails, no button is
// offered and search is all there is.
function useAskOffer(): AskOffer {
  const snapshot = useWorkspace((x) => x.snapshot);
  const live = useWorkspace(
    (x) => x.online && x.connected && !x.demo && !!x.backend,
  );
  const context = {
    live,
    reducedView: !!snapshot && isOwnerView(snapshot),
    mayRead: !!snapshot && programPermission(snapshot, "read"),
  };
  const availability = useAvailability(needsAvailability(context));
  return askOffer({ ...context, availability });
}

function useAvailability(wanted: boolean) {
  const backend = useWorkspace((x) => x.backend);
  const [availability, setAvailability] = useState<AssistantAvailability>();
  useEffect(() => {
    if (!wanted || !backend) return;
    let active = true;
    backend.assistantAvailability().then(
      (value) => active && setAvailability(value),
      // No answer means no offer: the person keeps search.
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [backend, wanted]);
  return availability;
}

// A fresh asker for each open sidebar, dropped with it. The backend is read
// when a question is sent, so a reconnect needs no new asker.
function useAsker() {
  const [reply, setReply] = useState<Reply>({ state: "idle" });
  const asker = useRef<Asker>(null);
  useEffect(() => {
    const created = createAsker(sendQuestion, setReply);
    asker.current = created;
    return () => created.dispose();
  }, []);
  return { reply, ask: (question: string) => asker.current?.ask(question) };
}

function sendQuestion(question: string): Promise<AssistantAnswer> {
  const { backend } = useWorkspace.getState();
  return backend
    ? backend.askAssistant(question, [])
    : Promise.reject(new Error(ASSISTANT_UNAVAILABLE_MESSAGE));
}

// Under the field: where a question goes, or why there is no button; nothing
// while the server's answer is not in.
function AskNote({ offer }: { offer: AskOffer }) {
  if (offer.kind === "none") return null;
  if (offer.kind === "message")
    return <NoticeBar tone="neutral">{offer.text}</NoticeBar>;
  return <p className="ask-ai-hint">{disclosureText(offer.provider)}</p>;
}

// An answer is text: each paragraph is a <p> whose characters are shown as
// they are, so markup or a link in a record, and so in an answer, is never
// read as either. The live region stays in the page so an answer is heard
// when it arrives; a refusal is its own alert, with nothing to press in it.
function AnswerView({ reply }: { reply: Reply }) {
  return (
    <>
      <div className="ask-ai-answer" aria-live="polite">
        {reply.state === "asking" && <p className="ask-ai-hint">Thinking…</p>}
        {reply.state === "answered" && <Answer answer={reply.answer} />}
      </div>
      {reply.state === "failed" && (
        <NoticeBar tone="warn" role="alert">
          {reply.message}
        </NoticeBar>
      )}
    </>
  );
}

function Answer({ answer }: { answer: AssistantAnswer }) {
  return (
    <>
      {answerParagraphs(answer.answer).map((paragraph, index) => (
        <p key={index} className="ask-ai-answer-text">
          {paragraph}
        </p>
      ))}
      <p className="ask-ai-hint">
        Ask AI reads only what you can see. Check the record before you rely on
        an answer.
      </p>
      {answer.nearCap && <NoticeBar tone="warn">{NEAR_CAP_NOTE}</NoticeBar>}
    </>
  );
}

// "Try Ask AI" is said only where the button is on offer and nothing has been
// asked, so it never points at a button that is not there or repeats itself
// beside an answer or a refusal.
function SearchResults(props: {
  query: string;
  hits: SearchHit[];
  suggestAsk: boolean;
  onFollow?: () => void;
  listRef: React.RefObject<HTMLUListElement | null>;
}) {
  if (props.query.trim().length < MIN_SEARCH_LENGTH) return null;
  if (!props.hits.length)
    return (
      <p className="ask-ai-hint">
        {props.suggestAsk
          ? "No records match. Try Ask AI."
          : "No records match."}
      </p>
    );
  return (
    <ul
      ref={props.listRef}
      className="ask-ai-results"
      aria-label="Matching records"
    >
      {props.hits.slice(0, RESULT_LIMIT).map((hit) => (
        <li key={`${hit.kind}:${hit.uuid}`}>
          <HitLink hit={hit} onClick={props.onFollow}>
            <span className="ask-ai-kind">{SEARCH_KIND_LABELS[hit.kind]}</span>
            <span className="ask-ai-title">{hit.title}</span>
            {hit.detail && <span className="ask-ai-detail">{hit.detail}</span>}
          </HitLink>
        </li>
      ))}
    </ul>
  );
}

function HitLink({
  hit,
  onClick,
  children,
}: {
  hit: SearchHit;
  onClick?: () => void;
  children: React.ReactNode;
}) {
  const { link } = hit;
  const common = { className: "ask-ai-hit", onClick, children };
  if ("manualUuid" in link)
    return (
      <Link
        {...common}
        to={link.to}
        params={{ manualUuid: link.manualUuid }}
        search={{ page: 1 }}
      />
    );
  if ("item" in link)
    return <Link {...common} to={link.to} search={{ item: link.item }} />;
  return <Link {...common} to={link.to} />;
}
