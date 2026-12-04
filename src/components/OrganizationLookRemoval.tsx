/**
 * Responsibility: The Look block's replaced images: the list of images the
 *   install no longer shows, their removal for good with a reason, and the
 *   removals already made.
 * Layer: UI. React component; system administrators only (the server
 *   refuses everyone else).
 * Dependencies: react, src/data (backend type, store), src/domain
 *   (brandingImages, brandingRemoval, settingVersions),
 *   ./OrganizationLookImages, ./ui.
 *
 * A replaced image stays public at its own address until it is removed, so
 * an administrator can take down one that should not be seen, such as a
 * photo of a person. Removal is online only and never queued.
 */
import { useState } from "react";
import type { Backend } from "../data/backend";
import { useWorkspace } from "../data/store";
import type { BrandImageKind } from "../domain/brandingImages";
import {
  ASSET_ROWS_LISTED,
  type BrandingImages,
  type DamagedBrandingVersion,
  type RemovedImage,
  type ReplacedImage,
} from "../domain/brandingRemoval";
import { SETTING_REASON_MAX_LENGTH } from "../domain/settingVersions";
import { useBrandingLoad } from "./OrganizationLookImages";
import { AsyncForm, Field, value } from "./ui";

const RECONNECT = "Reconnect to change.";
const REMOVAL_WARNING =
  "Removing deletes the file here. Copies already on devices or in saved PDFs stay where they are.";
const HELD_BACK = `Only images among the newest ${ASSET_ROWS_LISTED} uploaded files are listed. Older ones appear here as newer ones are removed.`;

const KIND_NAMES: Readonly<Record<BrandImageKind, string>> = {
  logo: "Logo",
  icons: "Icon set",
  aircraftPhoto: "Default aircraft photo",
};

/**
 * The images the install replaced, each removable for good with a reason,
 * and the removals already made, loaded again on each reconnect, each new
 * branding version and each removal.
 *
 * @returns The section once the list has loaded; nothing before, which
 *   offline means until the next connection. A loaded list stays offline
 *   with removal locked. A removal sends the version the list was read at,
 *   so a list read before another change is refused as stale.
 */
export function ReplacedImages() {
  const { backend, online, connected } = useWorkspace();
  const live = online && connected;
  const [loads, setLoads] = useState(0);
  const [status, setStatus] = useState("");
  const images = useBrandingLoad(readBrandingImages, loads);
  if (!images) return null;
  const { version } = images;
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
      {images.truncated && <p className="set-hint">{HELD_BACK}</p>}
      <p role="status" className="set-hint set-look-removal-status">
        {status}
      </p>
      <HistoryList removed={images.removed} damaged={images.damaged} />
    </section>
  );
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

function readBrandingImages(backend: Backend): Promise<BrandingImages> {
  return backend.brandingImages();
}
