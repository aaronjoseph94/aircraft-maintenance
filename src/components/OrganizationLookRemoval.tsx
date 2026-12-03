/**
 * Responsibility: The Look block's replaced images: the list of images the
 *   install no longer shows, their removal for good with a reason, and the
 *   removals already made.
 * Layer: UI. React component; system administrators only (the server
 *   refuses everyone else).
 * Dependencies: react, src/data/store.ts, src/domain (brandingImages,
 *   brandingRemoval, model, settingVersions types), ./ui,
 *   src/styles/screens/settings.css.
 *
 * A replaced image stays public at its own address until it is removed, so
 * an administrator can take down one that should not be seen, such as a
 * photo of a person. Removal is online only and never queued.
 */
import { useEffect, useState } from "react";
import { useWorkspace } from "../data/store";
import type { BrandImageKind } from "../domain/brandingImages";
import type {
  BrandingImages,
  DamagedBrandingVersion,
  RemovedImage,
  ReplacedImage,
} from "../domain/brandingRemoval";
import type { Snapshot } from "../domain/model";
import { SETTING_REASON_MAX_LENGTH } from "../domain/settingVersions";
import { AsyncForm, Field, value } from "./ui";

const RECONNECT = "Reconnect to change.";
const REMOVAL_WARNING =
  "Removing deletes the file here. Copies already on devices or in saved PDFs stay where they are.";

const KIND_NAMES: Readonly<Record<BrandImageKind, string>> = {
  logo: "Logo",
  icons: "Icon set",
  aircraftPhoto: "Default aircraft photo",
};

/**
 * The images the install replaced, each removable for good with a reason,
 * and the removals already made, loaded again on each reconnect and each
 * new branding version.
 *
 * @returns The section once the list has loaded; nothing before, which
 *   offline means until the next connection. A loaded list stays offline
 *   with removal locked. A removal sends the profile's branding version, so
 *   a list read before another change is refused as stale.
 */
export function ReplacedImages() {
  const { backend, online, connected } = useWorkspace();
  const version = useWorkspace((x) => profileVersion(x.snapshot));
  const live = online && connected;
  const [loads, setLoads] = useState(0);
  const [status, setStatus] = useState("");
  const images = useBrandingImages(version, loads);
  if (!images) return null;
  async function remove(assetId: string, data: FormData) {
    setStatus("");
    if (!backend) throw new Error(RECONNECT);
    const reason = value(data, "reason");
    await backend.removeBrandingImage({ assetId, reason, version });
    setStatus("Image removed.");
    setLoads((n) => n + 1);
  }
  return (
    <section className="set-look-image" aria-labelledby="look-replaced">
      <h3 id="look-replaced">Replaced images</h3>
      <p className="set-hint">{REMOVAL_WARNING}</p>
      <ReplacedList images={images.replaced} live={live} remove={remove} />
      <p role="status" className="set-hint set-look-removal-status">
        {status}
      </p>
      <HistoryList removed={images.removed} damaged={images.damaged} />
    </section>
  );
}

// Loaded again on each reconnect, each branding version and each removal.
function useBrandingImages(version: number, loads: number) {
  const { backend, online, connected } = useWorkspace();
  const live = online && connected;
  const [images, setImages] = useState<BrandingImages>();
  useEffect(() => {
    if (!live || !backend) return;
    let cancelled = false;
    backend.brandingImages().then(
      (next) => !cancelled && setImages(next),
      // The connection dropped or the caller is no administrator: the list
      // waits for the next load, as the branding record does.
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [backend, live, version, loads]);
  return images;
}

function ReplacedList({
  images,
  live,
  remove,
}: {
  images: ReplacedImage[];
  live: boolean;
  remove: (assetId: string, data: FormData) => Promise<void>;
}) {
  if (images.length === 0) return <p>No replaced images.</p>;
  return (
    <ul>
      {images.map((image) => (
        <li key={image.assetId}>
          <AsyncForm
            submitLabel="Remove image"
            disabled={!live}
            onSubmit={(data) => remove(image.assetId, data)}
          >
            <p>{`${KIND_NAMES[image.kind]} uploaded ${when(image.uploadedAt)} by ${image.uploadedBy}`}</p>
            <Field label="Reason for removing">
              <input
                name="reason"
                required
                maxLength={SETTING_REASON_MAX_LENGTH}
              />
            </Field>
          </AsyncForm>
        </li>
      ))}
    </ul>
  );
}

function HistoryList({
  removed,
  damaged,
}: {
  removed: RemovedImage[];
  damaged: DamagedBrandingVersion[];
}) {
  if (removed.length + damaged.length === 0) return null;
  return (
    <>
      <h4>Removed</h4>
      <ul>
        {removed.map((r) => (
          <li key={`${r.kind}-${r.assetVersion}-${r.at}`}>
            {`${KIND_NAMES[r.kind]} removed ${when(r.at)} by ${r.by}: ${r.reason}`}
          </li>
        ))}
        {damaged.map((d) => (
          <li key={`damaged-${d.version}`}>
            {`Branding version ${d.version}, saved ${when(d.at)} by ${d.by}, cannot be read.`}
          </li>
        ))}
      </ul>
    </>
  );
}

// Two images replaced on one day are told apart by the time.
function when(at: number): string {
  return new Date(at).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function profileVersion(
  s: Pick<Snapshot, "installProfile"> | null | undefined,
) {
  return s?.installProfile?.versions?.branding ?? 0;
}
