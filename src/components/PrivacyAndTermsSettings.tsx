/**
 * Responsibility: Settings → Organization's Privacy and terms block: each
 *   legal text's current version, and the editor that publishes the next.
 * Layer: UI. React components; system administrators only (Settings checks,
 *   and the server refuses everyone else).
 * Dependencies: react, @phosphor-icons/react, zod, src/data (backend type,
 *   errors, store), src/domain (legalTemplates, legalTexts, organization),
 *   ./LegalTextView, ./SettingsBlock, ./installBranding, ./ui,
 *   src/styles/screens/legal.css.
 *
 * A draft lives only on this device until it is published, so nothing the
 * administrator has not published reaches the server or any reader.
 */
import { useEffect, useState, type FormEvent } from "react";
import { WifiSlash } from "@phosphor-icons/react";
import { z } from "zod";
import type { Backend } from "../data/backend";
import { errorText, isStaleSave } from "../data/errors";
import { useWorkspace } from "../data/store";
import {
  fillOrganizationDetails,
  PRIVACY_TEMPLATE,
  TERMS_TEMPLATE,
} from "../domain/legalTemplates";
import {
  hiddenDirectionLines,
  LEGAL_KINDS,
  LEGAL_PUBLISH_NEEDS_SERVER,
  LEGAL_REASON_MAX,
  LEGAL_REFUSALS,
  LEGAL_TEXT_MAX,
  LEGAL_TITLES,
  unfilledPlaceholders,
  withoutHiddenDirection,
  type LegalKind,
  type LegalVersionSummary,
} from "../domain/legalTexts";
import { organizationOf } from "../domain/organization";
import { useInstallAppName } from "./installBranding";
import { LegalTextView, publishedLine } from "./LegalTextView";
import { Block } from "./SettingsBlock";
import { Field, Modal, useRevealError } from "./ui";
import "../styles/screens/legal.css";

const DESCRIPTION =
  "Have each text reviewed before you publish it. Everyone can read the published version from the sign-in screen and About these records.";
const NOT_PUBLISHED = "Not published (the shipped text is a draft)";
const RECONNECT = "Reconnect to publish.";
const LOAD_ERROR = "Unable to load the published versions.";
const NO_ORGANIZATION =
  "Save the organization's details under Details first, then fill them in.";
const TEMPLATES: Record<LegalKind, string> = {
  privacyNotice: PRIVACY_TEMPLATE,
  termsOfUse: TERMS_TEMPLATE,
};
const draftSchema = z.object({
  version: z.number().int().nonnegative(),
  text: z.string(),
  reason: z.string(),
});

/** An unpublished edit, kept on the device, and the version it started from. */
type Draft = z.infer<typeof draftSchema>;
type Versions = Partial<Record<LegalKind, LegalVersionSummary[]>>;

/**
 * The privacy notice and terms of use, each with its current version, and an
 * editor that publishes a new version. Publishing is online only and never
 * queued; the demo and an offline device can edit a draft but not publish.
 *
 * @returns The Privacy and terms block at the `privacy-and-terms` anchor. A
 *   publish appends a version with one change-log row and clears the draft;
 *   a publish refused as stale reloads the versions and asks before
 *   publishing over the newer one.
 */
export function PrivacyAndTermsSettings() {
  const versions = useLegalVersions();
  const [editing, setEditing] = useState<LegalKind>();
  const [status, setStatus] = useState("");
  const published = (kind: LegalKind, version: number) => {
    setStatus(`${LEGAL_TITLES[kind]} version ${version} published.`);
    setEditing(undefined);
    versions.reload();
  };
  return (
    <Block
      id="privacy-and-terms"
      title="Privacy and terms"
      description={DESCRIPTION}
    >
      {LEGAL_KINDS.map((kind) => (
        <LegalRow
          key={kind}
          kind={kind}
          versions={versions.lists[kind]}
          onEdit={() => setEditing(kind)}
        />
      ))}
      <BlockMessages
        reachable={versions.reachable}
        status={status}
        error={versions.error}
      />
      {editing && (
        <LegalEditor
          key={editing}
          kind={editing}
          latest={versions.lists[editing]?.[0]?.version ?? 0}
          onStale={versions.reload}
          onPublished={(version) => published(editing, version)}
          onClose={() => setEditing(undefined)}
        />
      )}
    </Block>
  );
}

// The offline line, the live region that announces each publish, and a
// failed load's alert.
function BlockMessages(props: {
  reachable: boolean;
  status: string;
  error: string;
}) {
  return (
    <>
      {!props.reachable && (
        <p className="set-hint set-offline">
          <WifiSlash size={16} aria-hidden="true" /> {RECONNECT}
        </p>
      )}
      <p role="status" className="set-hint set-live">
        {props.status}
      </p>
      {props.error && (
        <p role="alert" className="error">
          {props.error}
        </p>
      )}
    </>
  );
}

// The editor opens once the versions are known, so it starts from the
// right one.
function LegalRow(props: {
  kind: LegalKind;
  versions: LegalVersionSummary[] | undefined;
  onEdit: () => void;
}) {
  const title = LEGAL_TITLES[props.kind];
  return (
    <div className="legal-setting">
      <h4>{title}</h4>
      <p className="set-hint">{currentLine(props.versions)}</p>
      <button
        type="button"
        className="button small"
        disabled={!props.versions}
        onClick={props.onEdit}
      >
        Edit {title.toLowerCase()}
      </button>
    </div>
  );
}

function currentLine(versions: LegalVersionSummary[] | undefined) {
  const latest = versions?.[0];
  if (!versions) return "Loading…";
  if (!latest) return NOT_PUBLISHED;
  if (latest.damaged)
    return `Version ${latest.version} cannot be read. Publish a new version to replace it.`;
  return `${publishedLine(latest)} by ${latest.savedByName}`;
}

// Loads both lists again on each reconnect and after each publish; the
// demo's answer is [] at any time.
function useLegalVersions() {
  const { backend, online, connected, demo } = useWorkspace();
  const [lists, setLists] = useState<Versions>({});
  const [error, setError] = useState("");
  const [round, setRound] = useState(0);
  const reachable = demo || (online && connected);
  useEffect(() => {
    if (!backend || !reachable) return;
    let active = true;
    loadVersions(backend).then(
      (next) => {
        if (!active) return;
        setLists(next);
        setError("");
      },
      (e: unknown) => active && setError(errorText(e, LOAD_ERROR)),
    );
    return () => {
      active = false;
    };
  }, [backend, reachable, round]);
  return {
    lists,
    error,
    reachable,
    reload: () => setRound((r) => r + 1),
  };
}

async function loadVersions(backend: Backend): Promise<Versions> {
  const [privacyNotice, termsOfUse] = await Promise.all(
    LEGAL_KINDS.map((kind) => backend.legalVersions(kind)),
  );
  return { privacyNotice, termsOfUse };
}

interface EditorProps {
  kind: LegalKind;
  /** The newest published version; 0 when none is. */
  latest: number;
  onStale: () => void;
  onPublished: (version: number) => void;
  onClose: () => void;
}

function LegalEditor(props: EditorProps) {
  const edit = useDraft(props.kind, props.latest);
  const title = LEGAL_TITLES[props.kind];
  return (
    <Modal
      title={`Edit ${title.toLowerCase()}`}
      wide
      className="legal-editor"
      confirmDiscard={false}
      onClose={props.onClose}
    >
      {edit.draft ? (
        <DraftForm {...props} draft={edit.draft} edit={edit} />
      ) : (
        <p role={edit.error ? "alert" : "status"}>
          {edit.error || "Loading the current version…"}
        </p>
      )}
    </Modal>
  );
}

type DraftEdit = ReturnType<typeof useDraft>;

// The draft names the version it started from, so a draft older than the
// current version is never published over it unseen.
function DraftForm(props: EditorProps & { draft: Draft; edit: DraftEdit }) {
  const { draft, edit, kind } = props;
  const publish = usePublish(props);
  const problems = draftProblems(draft.text);
  const behind = draft.version < props.latest;
  const blocked = problems.length > 0 || behind || !draft.reason.trim();
  return (
    <form
      className="legal-editor-form"
      onSubmit={(e) => publish.submit(e, draft)}
    >
      {behind && <BehindNotice latest={props.latest} edit={edit} />}
      <DraftFields draft={draft} edit={edit} problems={problems} />
      <section aria-label="Preview" className="legal-preview">
        <PreviewText kind={kind} text={draft.text} />
      </section>
      <PublishMessages error={publish.error} alertRef={publish.alertRef} />
      <footer className="legal-editor-actions">
        <button type="button" className="button" onClick={props.onClose}>
          Close
        </button>
        <PublishButton
          version={draft.version + 1}
          blocked={blocked || publish.busy}
        />
      </footer>
    </form>
  );
}

function BehindNotice({ latest, edit }: { latest: number; edit: DraftEdit }) {
  return (
    <div className="callout" role="alert">
      <p>
        Version {latest} was published after this draft was started. Read it
        before you publish over it.
      </p>
      <button type="button" className="button small" onClick={edit.restart}>
        Start from version {latest}
      </button>{" "}
      <button
        type="button"
        className="button small"
        onClick={() => edit.change({ version: latest })}
      >
        Keep my draft
      </button>
    </div>
  );
}

function DraftFields(props: {
  draft: Draft;
  edit: DraftEdit;
  problems: string[];
}) {
  const { draft, edit } = props;
  const count = `${draft.text.length.toLocaleString("en-US")} of ${LEGAL_TEXT_MAX.toLocaleString("en-US")} characters.`;
  return (
    <>
      <OrganizationFill text={draft.text} edit={edit} />
      <Field label="Text" hint={count}>
        <textarea
          name="text"
          rows={16}
          value={draft.text}
          onChange={(e) => edit.change({ text: e.target.value })}
        />
      </Field>
      <DraftProblems problems={props.problems} edit={edit} text={draft.text} />
      <Field label="What changed" hint="Required. Shown in the change log.">
        <input
          name="reason"
          maxLength={LEGAL_REASON_MAX}
          value={draft.reason}
          onChange={(e) => edit.change({ reason: e.target.value })}
        />
      </Field>
    </>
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

function DraftProblems(props: {
  problems: string[];
  text: string;
  edit: DraftEdit;
}) {
  const hidden = hiddenDirectionLines(props.text).length > 0;
  if (!props.problems.length) return null;
  return (
    <div className="set-hint">
      {props.problems.map((problem) => (
        <p key={problem}>{problem}</p>
      ))}
      {hidden && (
        <button
          type="button"
          className="button small"
          onClick={() =>
            props.edit.change({ text: withoutHiddenDirection(props.text) })
          }
        >
          Remove hidden characters
        </button>
      )}
    </div>
  );
}

// The same rules the server applies, shown while typing; the reason and an
// unchanged text are checked by the server alone.
function draftProblems(text: string): string[] {
  const trimmed = text.trim();
  const left = unfilledPlaceholders(trimmed);
  const hidden = hiddenDirectionLines(trimmed);
  return [
    trimmed.length > LEGAL_TEXT_MAX ? LEGAL_REFUSALS.tooLong : "",
    left.length ? LEGAL_REFUSALS.placeholders(left) : "",
    hidden.length ? LEGAL_REFUSALS.direction(hidden) : "",
  ].filter(Boolean);
}

// The preview is the reader's page, the error-report section included; a
// version 0 shows no "published" line.
function PreviewText({ kind, text }: { kind: LegalKind; text: string }) {
  const snapshot = useWorkspace((s) => s.snapshot);
  const appName = useInstallAppName();
  return (
    <LegalTextView
      kind={kind}
      text={{ version: 0, text, savedAt: 0 }}
      organizationName={(snapshot && organizationOf(snapshot)?.name) || appName}
      online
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
      {(demo || !online || !connected) && <p className="callout">{reason}</p>}
      {props.error && (
        <p ref={props.alertRef} role="alert" className="error">
          {props.error}
        </p>
      )}
    </>
  );
}

function PublishButton(props: { version: number; blocked: boolean }) {
  const { demo, online, connected } = useWorkspace();
  return (
    <button
      type="submit"
      className="button primary"
      disabled={props.blocked || demo || !online || !connected}
    >
      Publish version {props.version}
    </button>
  );
}

function usePublish(props: EditorProps) {
  const backend = useWorkspace((s) => s.backend);
  const namespace = useWorkspace((s) => s.namespace);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { alertRef, rememberOrigin } = useRevealError(error);
  async function run(draft: Draft) {
    setBusy(true);
    setError("");
    try {
      const input = { kind: props.kind, ...draft };
      const saved = await backend!.publishLegalText(input);
      forgetDraft(draftKey(namespace, props.kind));
      props.onPublished(saved.version);
    } catch (e) {
      setError(errorText(e, "Unable to publish."));
      if (isStaleSave(e)) props.onStale();
    } finally {
      setBusy(false);
    }
  }
  const submit = (e: FormEvent<HTMLFormElement>, draft: Draft) => {
    e.preventDefault?.();
    rememberOrigin(e);
    void run(draft);
  };
  return { busy, error, alertRef, submit };
}

// The kept draft when there is one, else the current version, else the
// shipped template; every change is kept on the device at once. A current
// version that cannot be read starts from the template, on top of `latest`,
// so publishing replaces it.
function useDraft(kind: LegalKind, latest: number) {
  const backend = useWorkspace((s) => s.backend);
  const namespace = useWorkspace((s) => s.namespace);
  const key = draftKey(namespace, kind);
  const [draft, setDraft] = useState<Draft | undefined>(() => readDraft(key));
  const [error, setError] = useState("");
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (draft || !backend) return;
    let active = true;
    backend.legalText(kind).then(
      (text) =>
        active &&
        setDraft({
          version: text?.version ?? latest,
          text: text?.text ?? TEMPLATES[kind],
          reason: "",
        }),
      (e: unknown) => active && setError(errorText(e, LOAD_ERROR)),
    );
    return () => {
      active = false;
    };
  }, [backend, kind, latest, draft, round]);
  const change = (patch: Partial<Draft>) =>
    setDraft((now) => now && keepDraft(key, { ...now, ...patch }));
  const restart = () => {
    forgetDraft(key);
    setDraft(undefined);
    setRound((r) => r + 1);
  };
  return { draft, error, change, restart };
}

function draftKey(namespace: string, kind: LegalKind) {
  return `mr-legal:${namespace}:${kind}`;
}

function readDraft(key: string): Draft | undefined {
  try {
    const stored = localStorage.getItem(key);
    const read = stored ? draftSchema.safeParse(JSON.parse(stored)) : null;
    return read?.success ? read.data : undefined;
  } catch {
    // Blocked storage or a damaged entry: start from the current version.
    return undefined;
  }
}

function keepDraft(key: string, draft: Draft): Draft {
  try {
    localStorage.setItem(key, JSON.stringify(draft));
  } catch {
    // Full or blocked storage: the draft lasts while the editor is open.
  }
  return draft;
}

function forgetDraft(key: string) {
  try {
    localStorage.removeItem(key);
  } catch {
    // Blocked storage kept nothing to forget.
  }
}
