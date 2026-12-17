/**
 * Responsibility: Photos of the paper logbook on a flight or work order:
 *   taking or choosing one, the thumbnails, the full-size view with archive,
 *   the photos still waiting to upload, and the prompt after a flight saves.
 * Layer: UI. React components; writes through the workspace store.
 * Dependencies: react, @phosphor-icons/react, src/data (store,
 *   logbookPhotos, historyPages), src/domain/aircraftFiles.ts,
 *   src/domain/model.ts, ./AircraftFiles.tsx, ./FileLink.tsx, ./design.tsx,
 *   ./ui.tsx, src/styles/screens/logbook-photos.css.
 *
 * For its first year the program keeps paper logbooks beside the app; a
 * photo of the paper line ties the two. Photos are never deleted (ADR-0004):
 * archiving hides one and keeps its stored file.
 */
import { useEffect, useState } from "react";
import { Camera, FileText } from "@phosphor-icons/react";
import { useWorkspace } from "../data/store";
import { useRecordsSnapshot } from "../data/historyPages";
import {
  pendingPhotosFor,
  type PendingLogbookPhoto,
} from "../data/logbookPhotos";
import {
  hasAircraftFileTarget,
  canWriteAircraftFile,
  linkedLogbookPhotos,
  type AircraftFile,
  type AircraftFileLink,
} from "../domain/aircraftFiles";
import type { Snapshot } from "../domain/model";
import { AircraftFileArchiveForm } from "./AircraftFiles";
import { LinkedImage, OpenLink, useFileLink, type ShownLink } from "./FileLink";
import { Dialog, NoticeBar } from "./design";
import { errorText } from "./ui";
import "../styles/screens/logbook-photos.css";

const BYTES_PER_KB = 1024;
// Long enough for a screen reader to register the empty live region before
// its sentence arrives.
const ANNOUNCE_DELAY_MS = 100;
const PROMPT_REST = "Photo the paper logbook line now or later.";
const PDF_TYPE = "application/pdf";

/** The flight or work order a photo is attached to, on its aircraft. */
export interface LogbookPhotoTarget extends AircraftFileLink {
  aircraftUuid: string;
}

type PhotoDialogProps = {
  s: Snapshot;
  photo: AircraftFile;
  writer: boolean;
  onClose: () => void;
};

/**
 * A record's logbook page photos: the uploaded thumbnails, the ones still
 * waiting on this device, and, for a user who may write them, the control
 * that takes or chooses another.
 *
 * @param props.target - The flight or work order.
 * @param props.label - The control's text, such as "Add a photo of the
 *   logbook line".
 * @param props.compact - For a crowded row: the control shows the camera
 *   alone, square, and keeps its label for screen readers and as a tooltip.
 * @returns The strip, or null when there is nothing to show and nothing the
 *   user may add.
 */
export function LogbookPhotoStrip({
  target,
  label,
  compact = false,
}: {
  target: LogbookPhotoTarget;
  label: string;
  compact?: boolean;
}) {
  const { snapshot: s, pendingPhotos } = useWorkspace();
  const photos = linkedLogbookPhotos(s!.aircraftFiles, target);
  const waiting = pendingPhotosFor(pendingPhotos, target);
  const writer = canWriteAircraftFile(
    s!,
    target.aircraftUuid,
    target.linkedKind,
  );
  if (!photos.length && !waiting.length && !writer) return null;
  return (
    <div className="lp-strip">
      <LogbookPhotoThumbnails s={s!} photos={photos} writer={writer} />
      {waiting.map((p) => (
        <PendingThumbnail key={p.key} photo={p} />
      ))}
      {writer && (
        <LogbookPhotoControl target={target} label={label} compact={compact} />
      )}
    </div>
  );
}

/**
 * The camera control: a file input that opens the rear camera on a phone and
 * the file picker elsewhere, then attaches the photo through the workspace,
 * which uploads it or keeps it on the device until the record has synced.
 *
 * @param props.target - The flight or work order.
 * @param props.label - The control's text.
 * @param props.compact - Shows the camera alone; see LogbookPhotoStrip.
 * @returns The control with its status or error beneath.
 */
function LogbookPhotoControl({
  target,
  label,
  compact,
}: {
  target: LogbookPhotoTarget;
  label: string;
  compact: boolean;
}) {
  const { busy, error, message, attach } = usePhotoAttach(target);
  const text = busy ? "Attaching…" : label;
  return (
    <div className="lp-control">
      <label
        className={
          "button small lp-button" +
          (compact ? " lp-icon-button" : "") +
          (busy ? " lp-busy" : "")
        }
        title={compact ? label : undefined}
      >
        <Camera size={18} aria-hidden="true" />
        {compact ? <span className="sr-only">{text}</span> : text}
        <PhotoFileInput busy={busy} onFile={attach} />
      </label>
      {message && (
        <small role="status" className="lp-status">
          {message}
        </small>
      )}
      {error && (
        <small role="alert" className="error">
          {error}
        </small>
      )}
    </div>
  );
}

function PhotoFileInput({
  busy,
  onFile,
}: {
  busy: boolean;
  onFile: (file: File | undefined) => Promise<void>;
}) {
  return (
    <input
      type="file"
      accept="image/*"
      capture="environment"
      className="lp-input"
      disabled={busy}
      onChange={(e) => {
        const file = e.target.files?.[0];
        // Cleared so choosing the same file again still fires onChange.
        e.target.value = "";
        void onFile(file);
      }}
    />
  );
}

/**
 * The notice shown once a flight is saved, offering to photograph its
 * logbook line now; the photos already attached appear beside the control.
 * Its sentence shows from the first paint and is read once, from a hidden
 * polite status filled just after mount; the controls and thumbnails sit
 * outside it, so attaching a photo announces nothing more.
 *
 * @param props.target - The flight just saved, which may still be in the
 *   outbox: a photo then waits on the device until it syncs.
 * @param props.onDismiss - Closes the notice.
 */
export function LogbookPhotoPrompt({
  target,
  onDismiss,
}: {
  target: LogbookPhotoTarget;
  onDismiss: () => void;
}) {
  const announced = useAfterMount(ANNOUNCE_DELAY_MS);
  return (
    <NoticeBar tone="good" icon={Camera} className="lp-prompt">
      {/* Seen from the first paint so nothing moves; read once, by the
       * hidden live region that receives the same words after mount. */}
      <span className="lp-prompt-text" aria-hidden="true">
        <strong>Flight saved.</strong> {PROMPT_REST}
      </span>
      <span role="status" className="sr-only">
        {announced && `Flight saved. ${PROMPT_REST}`}
      </span>
      <div className="lp-prompt-actions">
        <LogbookPhotoStrip
          target={target}
          label="Add a photo of the logbook line"
        />
        <button type="button" className="button small" onClick={onDismiss}>
          Done
        </button>
      </div>
    </NoticeBar>
  );
}

/**
 * A queued photo's thumbnail, marked as waiting or, after a refusal, as
 * needing attention in the Sync center.
 *
 * @param props.photo - The queued photo.
 */
export function PendingThumbnail({ photo }: { photo: PendingLogbookPhoto }) {
  const url = useBlobUrl(photo.blob);
  return (
    <span
      className={"lp-thumb lp-pending" + (photo.error ? " lp-failed" : "")}
      title={photo.error || "Waiting to upload"}
    >
      {photo.type === PDF_TYPE ? (
        <FileText size={28} aria-hidden="true" />
      ) : (
        <img src={url} alt={`${photo.name}, waiting to upload`} />
      )}
      <span className="lp-badge">{photo.error ? "Failed" : "Waiting"}</span>
    </span>
  );
}

// True once `delayMs` has passed since the component mounted. A live region
// inserted with its text already in it is not announced by every screen
// reader (iOS VoiceOver among them), so the text follows the empty region.
function useAfterMount(delayMs: number): boolean {
  const [after, setAfter] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setAfter(true), delayMs);
    return () => window.clearTimeout(timer);
  }, [delayMs]);
  return after;
}

// A record on screen that the workspace lacks came from a history page: the
// server holds it, so its photo need not wait for it to sync.
function usePhotoAttach(target: LogbookPhotoTarget) {
  const { attachLogbookPhoto, snapshot } = useWorkspace();
  const records = useRecordsSnapshot();
  const olderRecord =
    !!records &&
    !!snapshot &&
    hasAircraftFileTarget(records, target.aircraftUuid, target) &&
    !hasAircraftFileTarget(snapshot, target.aircraftUuid, target);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  async function attach(file?: File) {
    if (!file) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await attachLogbookPhoto({ ...target, olderRecord }, file);
      setMessage(useWorkspace.getState().notice);
    } catch (e) {
      setError(errorText(e, "Unable to attach the photo."));
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, message, attach };
}

function LogbookPhotoThumbnails({
  s,
  photos,
  writer,
}: {
  s: Snapshot;
  photos: AircraftFile[];
  writer: boolean;
}) {
  const [open, setOpen] = useState<AircraftFile | null>(null);
  const shown = open && photos.find((p) => p.uuid === open.uuid);
  return (
    <>
      {photos.map((p) => (
        <PhotoThumbnail key={p.uuid} photo={p} onOpen={() => setOpen(p)} />
      ))}
      {shown && (
        <PhotoDialog
          s={s}
          photo={shown}
          writer={writer}
          onClose={() => setOpen(null)}
        />
      )}
    </>
  );
}

function PhotoThumbnail({
  photo,
  onOpen,
}: {
  photo: AircraftFile;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      className="lp-thumb"
      aria-label={`Open logbook photo ${photo.name}`}
      onClick={onOpen}
    >
      {photo.type === PDF_TYPE ? (
        <FileText size={28} aria-hidden="true" />
      ) : (
        <LinkedImage
          file={{ kind: "aircraftFile", id: photo.uuid }}
          alt=""
          fallback={<Camera size={28} aria-hidden="true" />}
        />
      )}
    </button>
  );
}

// Full size, with the archive form for a writer while connected.
function PhotoDialog({ s, photo, writer, onClose }: PhotoDialogProps) {
  const { backend, online, connected } = useWorkspace();
  const link = useFileLink(
    { kind: "aircraftFile", id: photo.uuid },
    { keepFresh: true },
  );
  const [archiving, setArchiving] = useState(false);
  const aircraft = s.aircraft.find((a) => a.uuid === photo.aircraftUuid);
  return (
    <Dialog
      title={`Logbook page — ${aircraft?.registration ?? ""}`}
      subtitle={`${photo.name} · uploaded ${new Date(photo.uploadedAt).toLocaleDateString()} · ${Math.ceil(photo.size / BYTES_PER_KB)} KB`}
      size="wide"
      className="lp-dialog"
      onClose={onClose}
    >
      <PhotoMedia photo={photo} link={link} />
      {writer && backend && online && connected && !archiving && (
        <button
          type="button"
          className="button small"
          onClick={() => setArchiving(true)}
        >
          Archive photo
        </button>
      )}
      {archiving && (
        <AircraftFileArchiveForm
          file={photo}
          onArchive={async (reason) => {
            await backend!.archiveAircraftFile(photo.uuid, reason);
            onClose();
          }}
          onCancel={() => setArchiving(false)}
        />
      )}
    </Dialog>
  );
}

// An image draws in the dialog; a PDF, or an image not yet linked, offers
// Open or says why it cannot.
function PhotoMedia({ photo, link }: { photo: AircraftFile; link: ShownLink }) {
  if (photo.type === PDF_TYPE || !link.url)
    return <OpenLink link={link} name={photo.name} />;
  return <img className="lp-full" src={link.url} alt={photo.name} />;
}

function useBlobUrl(blob: Blob): string {
  const [url, setUrl] = useState("");
  useEffect(() => {
    const local = URL.createObjectURL(blob);
    setUrl(local);
    return () => URL.revokeObjectURL(local);
  }, [blob]);
  return url;
}
