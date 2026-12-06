/**
 * Responsibility: The dialog that edits one legal text and publishes its next
 *   version, from a draft kept on the device per administrator.
 * Layer: UI. React components; system administrators only (Settings checks,
 *   and the server refuses everyone else).
 * Dependencies: react, @phosphor-icons/react, src/data (errors,
 *   legalDrafts, store), src/domain (legalTemplates, legalTexts, lineDiff,
 *   organization), ./design, ./installBranding, ./LegalTextView, ./ui.
 *
 * A draft lives only on this device until it is published, so nothing the
 * administrator has not published reaches the server or any reader. It names
 * the version it started from, so it is never published over a different
 * version unseen.
 */
import { Info, WarningCircle, WifiSlash } from "@phosphor-icons/react";
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type RefObject,
} from "react";
import { errorText, isStaleSave } from "../data/errors";
import {
  forgetLegalDraft,
  keepLegalDraft,
  legalDraftKey,
  readLegalDraft,
  type LegalDraft,
} from "../data/legalDrafts";
import { useWorkspace } from "../data/store";
import {
  fillOrganizationDetails,
  PRIVACY_TEMPLATE,
  TERMS_TEMPLATE,
} from "../domain/legalTemplates";
import {
  characterCount,
  hiddenCharacterLines,
  LEGAL_PUBLISH_NEEDS_SERVER,
  LEGAL_REASON_MAX,
  LEGAL_REFUSALS,
  LEGAL_TEXT_MAX,
  LEGAL_TITLES,
  unfilledPlaceholders,
  withoutHiddenCharacters,
  type LegalKind,
  type PublishedLegalText,
} from "../domain/legalTexts";
import { diffLines, type DiffLine } from "../domain/lineDiff";
import { organizationOf } from "../domain/organization";
import { NoticeBar } from "./design";
import { useInstallAppName } from "./installBranding";
import { LegalTextView } from "./LegalTextView";
import { Field, Modal, useRevealError } from "./ui";

/** What the block above tells the editor, and hears back from it. */
export interface LegalEditorProps {
  kind: LegalKind;
  /** The newest published version; 0 when none is. */
  latest: number;
  /** A publish was refused as stale: the versions need reloading. */
  onStale: () => void;
  onPublished: (version: number) => void;
  onClose: () => void;
}

/** The text an offline device cannot open, and why Publish is off. */
export const RECONNECT = "Reconnect to publish.";
const OFFLINE_NO_DRAFT =
  "Reconnect to load the current version. Only a draft kept on this device opens offline.";
const LOAD_ERROR = "Unable to load the current version.";
const NO_ORGANIZATION =
  "Save the organization's details under Details first, then fill them in.";
const TEMPLATES: Record<LegalKind, string> = {
  privacyNotice: PRIVACY_TEMPLATE,
  termsOfUse: TERMS_TEMPLATE,
};
const DIFF_MARKS: Record<DiffLine["kind"], string> = {
  same: " ",
  removed: "−",
  added: "+",
};

/**
 * Edits one legal text in a dialog and publishes it as the next version.
 * Publishing is online only and never queued; the demo and an offline device
 * can edit a kept draft but not publish.
 *
 * @param props - See {@link LegalEditorProps}.
 * @returns The dialog. A publish appends a version with one change-log row
 *   and forgets the draft; a draft from any version but `latest` asks first.
 */
export function LegalEditor(props: LegalEditorProps) {
  const edit = useDraft(props.kind, props.latest);
  return (
    <Modal
      title={`Edit ${LEGAL_TITLES[props.kind].toLowerCase()}`}
      wide
      className="legal-editor"
      confirmDiscard={false}
      onClose={props.onClose}
    >
      {edit.draft ? (
        <DraftForm {...props} draft={edit.draft} edit={edit} />
      ) : (
        <DraftLoading error={edit.error} reachable={edit.reachable} />
      )}
    </Modal>
  );
}

/**
 * Whether the signed-in administrator keeps a draft of a text on this device.
 *
 * @param kind - Which text.
 * @returns False while no user is signed in.
 */
export function useKeptLegalDraft(kind: LegalKind): boolean {
  const key = useDraftKey(kind);
  return key !== undefined && readLegalDraft(key) !== undefined;
}

function DraftLoading(props: { error: string; reachable: boolean }) {
  if (props.error)
    return (
      <p role="alert" className="error">
        {props.error}
      </p>
    );
  if (!props.reachable)
    return <NoticeBar icon={WifiSlash}>{OFFLINE_NO_DRAFT}</NoticeBar>;
  return <p role="status">Loading the current version…</p>;
}

type DraftEdit = ReturnType<typeof useDraft>;
type FormProps = LegalEditorProps & { draft: LegalDraft; edit: DraftEdit };

function DraftForm(props: FormProps) {
  const { draft, kind } = props;
  const publish = usePublish(props);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const focusText = () => textRef.current?.focus();
  const problems = draftProblems(draft);
  const behind = draft.version !== props.latest;
  return (
    <form
      className="legal-editor-form"
      onSubmit={(e) => publish.submit(e, draft)}
    >
      {behind && (
        <BehindNotice
          {...props}
          focusText={focusText}
          clearError={publish.clear}
        />
      )}
      <DraftFields {...props} textRef={textRef} problems={problems} />
      <section aria-label="Preview" className="legal-preview">
        <PreviewText kind={kind} text={draft.text} />
      </section>
      <PublishMessages error={publish.error} alertRef={publish.alertRef} />
      <PublishFooter
        version={draft.version + 1}
        blocked={problems.length > 0 || behind || !draft.reason.trim()}
        busy={publish.busy}
        onClose={props.onClose}
      />
    </form>
  );
}

type NoticeProps = FormProps & {
  focusText: () => void;
  clearError: () => void;
};

// A draft from an older version would replace a newer one, and one from a
// version newer than any published (an install reset at the same address)
// would be refused as stale on every try; both ask first.
function BehindNotice(props: NoticeProps) {
  const { draft, latest, edit } = props;
  const [comparing, setComparing] = useState(false);
  return (
    <NoticeBar tone="warn" icon={WarningCircle}>
      <p role="alert">
        This draft started from version {draft.version};{" "}
        {latest
          ? `the newest published version is ${latest}. Read it before you publish over it.`
          : "no version is published now."}
      </p>
      <NoticeActions
        {...props}
        comparing={comparing}
        onCompare={() => setComparing(!comparing)}
      />
      {!edit.reachable && <p>{reconnectToCompare(latest)}</p>}
      {edit.error && (
        <p role="alert" className="error">
          {edit.error}
        </p>
      )}
      {comparing && <Differences kind={props.kind} text={draft.text} />}
    </NoticeBar>
  );
}

// Starting again and keeping the draft both unmount the notice, so each
// hands focus to the text box rather than drop it to the page. Starting again
// needs the server, so offline it is off, as comparing is.
function NoticeActions(
  props: NoticeProps & { comparing: boolean; onCompare: () => void },
) {
  const { latest, edit } = props;
  const restart = () => {
    props.focusText();
    edit.restart();
  };
  const keep = () => {
    props.clearError();
    edit.change({ version: latest });
    props.focusText();
  };
  return (
    <p>
      {latest > 0 && (
        <button
          type="button"
          className="button small"
          aria-expanded={props.comparing}
          disabled={!edit.reachable}
          onClick={props.onCompare}
        >
          Review the differences
        </button>
      )}{" "}
      <button
        type="button"
        className="button small"
        disabled={!edit.reachable}
        onClick={restart}
      >
        {startLabel(latest)}
      </button>{" "}
      <button type="button" className="button small" onClick={keep}>
        Keep my draft
      </button>
    </p>
  );
}

// Lines show without hidden characters, as readers would see them; the
// draft's own are listed as problems below the text box.
function Differences({ kind, text }: { kind: LegalKind; text: string }) {
  const newest = useNewestText(kind);
  if (newest.error) return <p className="error">{newest.error}</p>;
  if (newest.text === undefined) return <p role="status">Loading…</p>;
  if (newest.text === null)
    return (
      <p>The newest version cannot be read, so there is nothing to compare.</p>
    );
  const changed = diffLines(newest.text.text, text).filter(
    (line) => line.kind !== "same",
  );
  if (!changed.length) return <p>No lines differ.</p>;
  return (
    <>
      <p>
        Lines marked − are only in version {newest.text.version}; lines marked +
        are only in your draft.
      </p>
      <ol className="legal-diff">
        {changed.map((line, n) => (
          <li key={n}>
            <DiffText line={line} />
          </li>
        ))}
      </ol>
    </>
  );
}

function startLabel(latest: number): string {
  return latest
    ? `Start from version ${latest}`
    : "Start from the shipped text";
}

function reconnectToCompare(latest: number): string {
  return latest
    ? `Reconnect to review the differences or start from version ${latest}.`
    : "Reconnect to start from the shipped text.";
}

function DiffText({ line }: { line: DiffLine }) {
  const text = `${DIFF_MARKS[line.kind]} ${withoutHiddenCharacters(line.text)}`;
  return line.kind === "removed" ? <del>{text}</del> : <ins>{text}</ins>;
}

function useNewestText(kind: LegalKind) {
  const backend = useWorkspace((s) => s.backend);
  const [newest, setNewest] = useState<{
    text?: PublishedLegalText | null;
    error: string;
  }>({ error: "" });
  useEffect(() => {
    if (!backend) return;
    let active = true;
    backend.legalText(kind).then(
      (text) => active && setNewest({ text, error: "" }),
      (e: unknown) => active && setNewest({ error: errorText(e, LOAD_ERROR) }),
    );
    return () => {
      active = false;
    };
  }, [backend, kind]);
  return newest;
}

// The problems are a live region that is always there, so a screen reader
// hears each one appear and go as the administrator types.
function DraftFields(
  props: FormProps & {
    textRef: RefObject<HTMLTextAreaElement | null>;
    problems: string[];
  },
) {
  const { draft, edit } = props;
  const count = `${characterCount(draft.text).toLocaleString("en-US")} of ${LEGAL_TEXT_MAX.toLocaleString("en-US")} characters.`;
  return (
    <>
      <OrganizationFill text={draft.text} edit={edit} />
      <Field label={`${LEGAL_TITLES[props.kind]} text`} hint={count}>
        <textarea
          ref={props.textRef}
          name="text"
          rows={16}
          value={draft.text}
          onChange={(e) => edit.change({ text: e.target.value })}
        />
      </Field>
      <div role="status" className="set-hint legal-problems">
        {props.problems.map((problem) => (
          <p key={problem}>{problem}</p>
        ))}
      </div>
      <RemoveHidden
        draft={draft}
        edit={edit}
        onDone={() => props.textRef.current?.focus()}
      />
      <Field label="What changed" hint="Required. Shown in the change log.">
        <input
          name="reason"
          value={draft.reason}
          onChange={(e) => edit.change({ reason: e.target.value })}
        />
      </Field>
    </>
  );
}

function RemoveHidden(props: {
  draft: LegalDraft;
  edit: DraftEdit;
  onDone: () => void;
}) {
  const { text, reason } = props.draft;
  if (!hasHidden(text) && !hasHidden(reason)) return null;
  const remove = () => {
    props.edit.change({
      text: withoutHiddenCharacters(text),
      reason: withoutHiddenCharacters(reason),
    });
    props.onDone();
  };
  return (
    <button type="button" className="button small" onClick={remove}>
      Remove hidden characters
    </button>
  );
}

// Filled from the administrators' full record: the profile has no contact
// person, so contact placeholders could never fill from it.
function OrganizationFill({ text, edit }: { text: string; edit: DraftEdit }) {
  const backend = useWorkspace((s) => s.backend);
  const [error, setError] = useState("");
  async function fill() {
    setError("");
    try {
      const record = await backend!.organizationRecord();
      if (!record.organization) return setError(NO_ORGANIZATION);
      edit.change({ text: fillOrganizationDetails(text, record.organization) });
    } catch (e) {
      // The text stays as typed; the administrator can retry or type it.
      setError(errorText(e, "Unable to load the organization's details."));
    }
  }
  return (
    <p>
      <button
        type="button"
        className="button small"
        onClick={() => void fill()}
      >
        Fill in organization details
      </button>
      {error && (
        <span role="alert" className="error">
          {" "}
          {error}
        </span>
      )}
    </p>
  );
}

// The server's rules, shown while typing, in its order; a missing reason
// is shown by the disabled Publish, and an unchanged text by the server.
function draftProblems({ text, reason }: LegalDraft): string[] {
  const left = unfilledPlaceholders(text.trim());
  const lines = hiddenCharacterLines(text);
  return [
    characterCount(text.trim()) > LEGAL_TEXT_MAX ? LEGAL_REFUSALS.tooLong : "",
    characterCount(reason.trim()) > LEGAL_REASON_MAX
      ? LEGAL_REFUSALS.reason
      : "",
    left.length ? LEGAL_REFUSALS.placeholders(left) : "",
    lines.length ? LEGAL_REFUSALS.hidden(lines) : "",
    hasHidden(reason) ? LEGAL_REFUSALS.hiddenReason : "",
  ].filter(Boolean);
}

function hasHidden(text: string) {
  return hiddenCharacterLines(text).length > 0;
}

// The preview is the reader's page, the error-report section included, set
// below the dialog's title; a version 0 shows no "published" line.
function PreviewText({ kind, text }: { kind: LegalKind; text: string }) {
  const snapshot = useWorkspace((s) => s.snapshot);
  const appName = useInstallAppName();
  return (
    <LegalTextView
      kind={kind}
      text={{ version: 0, text, savedAt: 0 }}
      organizationName={(snapshot && organizationOf(snapshot)?.name) || appName}
      online
      headingLevel={3}
    />
  );
}

function PublishMessages(props: {
  error: string;
  alertRef: ReturnType<typeof useRevealError>["alertRef"];
}) {
  const { demo, online, connected } = useWorkspace();
  const reason = demo ? LEGAL_PUBLISH_NEEDS_SERVER : RECONNECT;
  return (
    <>
      {(demo || !online || !connected) && (
        <NoticeBar icon={Info}>{reason}</NoticeBar>
      )}
      {props.error && (
        <p ref={props.alertRef} role="alert" className="error">
          {props.error}
        </p>
      )}
    </>
  );
}

function PublishFooter(props: {
  version: number;
  blocked: boolean;
  busy: boolean;
  onClose: () => void;
}) {
  const { demo, online, connected } = useWorkspace();
  const off = props.blocked || props.busy || demo || !online || !connected;
  return (
    <footer className="legal-editor-actions">
      <button type="button" className="button" onClick={props.onClose}>
        Close
      </button>
      <button type="submit" className="button primary" disabled={off}>
        Publish version {props.version}
      </button>
    </footer>
  );
}

function usePublish(props: LegalEditorProps) {
  const backend = useWorkspace((s) => s.backend);
  const key = useDraftKey(props.kind);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { alertRef, rememberOrigin } = useRevealError(error);
  async function run(draft: LegalDraft) {
    setBusy(true);
    setError("");
    try {
      const saved = await backend!.publishLegalText({
        kind: props.kind,
        ...draft,
      });
      if (key) forgetLegalDraft(key);
      props.onPublished(saved.version);
    } catch (e) {
      setError(errorText(e, "Unable to publish."));
      if (isStaleSave(e)) props.onStale();
    } finally {
      setBusy(false);
    }
  }
  const submit = (e: FormEvent<HTMLFormElement>, draft: LegalDraft) => {
    e.preventDefault();
    rememberOrigin(e);
    void run(draft);
  };
  return { busy, error, alertRef, submit, clear: () => setError("") };
}

function useDraftKey(kind: LegalKind): string | undefined {
  const namespace = useWorkspace((s) => s.namespace);
  const userId = useWorkspace((s) => s.snapshot?.user.id);
  return userId ? legalDraftKey(namespace, userId, kind) : undefined;
}

// The kept draft when there is one, else the current version, else the
// shipped template; every change is kept on the device at once. A current
// version that cannot be read starts from the template, on top of `latest`,
// so publishing replaces it. Starting again keeps the draft, on screen and on
// the device, until the current version arrives; after a failed load, the
// next click retries.
function useDraft(kind: LegalKind, latest: number) {
  const { backend, online, connected, demo } = useWorkspace();
  const key = useDraftKey(kind);
  const reachable = demo || (online && connected);
  const [draft, setDraft] = useState(() =>
    key ? readLegalDraft(key) : undefined,
  );
  const [error, setError] = useState("");
  const [restarting, setRestarting] = useState(false);
  const needed = restarting || !draft;
  useEffect(() => {
    if (!needed || !backend || !reachable) return;
    let active = true;
    backend
      .legalText(kind)
      .then(
        (text) => {
          if (!active) return;
          if (restarting && key) forgetLegalDraft(key);
          setDraft(startingDraft(kind, text, latest));
        },
        (e: unknown) => active && setError(errorText(e, LOAD_ERROR)),
      )
      .finally(() => active && setRestarting(false));
    return () => {
      active = false;
    };
  }, [backend, key, kind, latest, reachable, needed, restarting]);
  const change = (patch: Partial<LegalDraft>) =>
    setDraft((now) => now && keep(key, { ...now, ...patch }));
  const restart = () => {
    setError("");
    setRestarting(true);
  };
  return { draft, error, reachable, change, restart };
}

function startingDraft(
  kind: LegalKind,
  text: PublishedLegalText | null,
  latest: number,
): LegalDraft {
  return {
    version: text?.version ?? latest,
    text: text?.text ?? TEMPLATES[kind],
    reason: "",
  };
}

function keep(key: string | undefined, draft: LegalDraft): LegalDraft {
  return key ? keepLegalDraft(key, draft) : draft;
}
