/**
 * Responsibility: Settings → Organization's Privacy and terms block: each
 *   legal text's current version, and the editor that publishes the next.
 * Layer: UI. React components; system administrators only (Settings checks,
 *   and the server refuses everyone else).
 * Dependencies: react, @phosphor-icons/react, src/data (backend type,
 *   errors, store), src/domain/legalTexts.ts, ./LegalEditor, ./LegalTextView,
 *   ./SettingsBlock, src/styles/screens/legal.css.
 */
import { useEffect, useState } from "react";
import { WifiSlash } from "@phosphor-icons/react";
import type { Backend } from "../data/backend";
import { errorText } from "../data/errors";
import { useWorkspace } from "../data/store";
import {
  LEGAL_KINDS,
  LEGAL_TITLES,
  type LegalKind,
  type LegalVersionSummary,
} from "../domain/legalTexts";
import { LegalEditor, RECONNECT, useKeptLegalDraft } from "./LegalEditor";
import { publishedLine } from "./LegalTextView";
import { Block } from "./SettingsBlock";
import "../styles/screens/legal.css";

const DESCRIPTION =
  "Have each text reviewed before you publish it. Everyone can read the published version from the sign-in screen and About these records.";
const NOT_PUBLISHED = "Not published (the shipped text is a draft)";
const LOAD_ERROR = "Unable to load the published versions.";
type Versions = Partial<Record<LegalKind, LegalVersionSummary[]>>;

/**
 * The privacy notice and terms of use, each with its current version, and an
 * editor that publishes a new version.
 *
 * @returns The Privacy and terms block at the `privacy-and-terms` anchor. A
 *   publish is announced and reloads the versions; so does a publish refused
 *   as stale, after which the editor asks before publishing over the newer
 *   version.
 */
export function PrivacyAndTermsSettings() {
  const versions = useLegalVersions();
  const [editing, setEditing] = useState<LegalKind>();
  const [status, setStatus] = useState("");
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
      <BlockMessages {...versions} status={status} />
      {editing && (
        <LegalEditor
          key={editing}
          kind={editing}
          latest={versions.lists[editing]?.[0]?.version ?? 0}
          onStale={versions.reload}
          onPublished={(version) => {
            setStatus(`${LEGAL_TITLES[editing]} version ${version} published.`);
            setEditing(undefined);
            versions.reloadAfterPublish();
          }}
          onClose={() => setEditing(undefined)}
        />
      )}
    </Block>
  );
}

// The offline line, the live region that announces each publish, and a
// failed load's alert with Try again.
function BlockMessages(props: {
  reachable: boolean;
  status: string;
  error: string;
  reload: () => void;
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
        <div role="alert">
          <p className="error">{props.error}</p>
          <button type="button" className="button small" onClick={props.reload}>
            Try again
          </button>
        </div>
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
  const kept = useKeptLegalDraft(props.kind);
  return (
    <div className="legal-setting">
      <h4>{title}</h4>
      <p className="set-hint">
        {currentLine(props.versions)}
        {kept && " · Unpublished draft on this device"}
      </p>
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

// Loads both lists again on each reconnect, after each publish and on Try
// again; the demo's answer is [] at any time. A publish drops the lists it
// made out of date, so Edit stays off until the new version is listed and the
// editor never compares a fresh draft with the version before it.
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
  const reload = () => setRound((r) => r + 1);
  const reloadAfterPublish = () => {
    setLists({});
    reload();
  };
  return { lists, error, reachable, reload, reloadAfterPublish };
}

async function loadVersions(backend: Backend): Promise<Versions> {
  const [privacyNotice, termsOfUse] = await Promise.all(
    LEGAL_KINDS.map((kind) => backend.legalVersions(kind)),
  );
  return { privacyNotice, termsOfUse };
}
