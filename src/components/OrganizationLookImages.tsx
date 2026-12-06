/**
 * Responsibility: The Look block's logo, icon and default aircraft photo
 *   rows, and the reset that repairs a stored branding that cannot be read.
 * Layer: UI. React components; system administrators only (the server
 *   refuses everyone else).
 * Dependencies: react, src/data (backend type, brandingImages, errors,
 *   store), src/domain (accentPalettes, branding, brandingImages, model),
 *   ./brandingImages, ./design, ./installBranding, ./ui.
 *
 * Images are prepared and checked here so a refusal comes before a slow
 * upload; the server checks every byte again and decides. Saves are online
 * only and never queued.
 */
import { useEffect, useState } from "react";
import type { Backend } from "../data/backend";
import {
  prepareAircraftPhoto,
  prepareIcons,
  prepareLogo,
  type IconMode,
} from "../data/brandingImages";
import { useWorkspace } from "../data/store";
import { ACCENT_PALETTES } from "../domain/accentPalettes";
import {
  brandingOf,
  ICON_SOURCES,
  type BrandingCommand,
  type BrandingRecord,
} from "../domain/branding";
import {
  AIRCRAFT_PHOTO_MAX_BYTES,
  assertBrandImages,
  ICON_MAX_BYTES,
  LOGO_MAX_BYTES,
  type BrandImageKind,
} from "../domain/brandingImages";
import type { Snapshot } from "../domain/model";
import { useBrandingImageSrc } from "./brandingImages";
import { AircraftArt, Wordmark } from "./design";
import { useInstallAppName } from "./installBranding";
import { AsyncForm, Field, value } from "./ui";

const RECONNECT = "Reconnect to change.";
const NO_FILE = "Choose an image file.";
const NO_CHANGES = "No changes to save.";
const DAMAGED = "The saved branding cannot be read. Reset it to the defaults.";
const IMAGE_TYPES = "image/png,image/jpeg,image/webp";
const STANDARD_ICON = "/icons/192.png";
const PREVIEW_ICON_FILE = "192.png";
const SIMPLER_IMAGE =
  "Choose a simpler image, such as a logo on a plain background.";
const ICON_PREVIEW_SIZE = 48;
const PHOTO_PREVIEW_WIDTH = 256;

// A photo re-encoded as a lossless PNG outgrows these limits; the user chose
// neither the format nor the size, so only a simpler image helps.
const TOO_DETAILED: Readonly<Record<"logo" | "icons", string>> = {
  logo: `This image has too much detail for a logo. ${SIMPLER_IMAGE}`,
  icons: `This image has too much detail for an icon. ${SIMPLER_IMAGE}`,
};
// The default aircraft photo is saved as WebP, which fits unless the photo
// is unusually detailed. A browser that cannot encode WebP (every browser on
// iPhone and iPad) makes a lossless PNG instead, which a photo outgrows; no
// browser choice is offered, because on those devices none helps.
const PHOTO_TOO_DETAILED =
  "This photo has too much detail to upload. Choose a simpler photo, or crop it closer to the aircraft.";
const PHOTO_SAVED_LOSSLESS =
  "This browser saves photos at full quality, which makes this one larger than 1 MiB. Choose a smaller or simpler photo, or crop it closer to the aircraft.";
const MAX_BYTES: Readonly<Record<BrandImageKind, number>> = {
  logo: LOGO_MAX_BYTES,
  icons: ICON_MAX_BYTES,
  aircraftPhoto: AIRCRAFT_PHOTO_MAX_BYTES,
};

const BACKGROUNDS: Readonly<Record<IconMode, string>> = {
  white: "White",
  accent: "Accent color",
  square: "Fill the square",
};

/**
 * The administrators' record of the stored branding, loaded again on each
 * reconnect and each new branding version, so a reset clears its damage
 * once the profile moves on.
 *
 * @returns The record; undefined until it loads, when it cannot be loaded,
 *   and offline before the first load. An earlier record stays offline.
 */
export function useBrandingRecord(): BrandingRecord | undefined {
  return useBrandingLoad(readBrandingRecord);
}

/**
 * Loads an administrators' view of the branding while connected, again on
 * each reconnect, each new branding version and each change of `reloads`.
 *
 * @param load - Reads the view; keep it the same function between renders.
 * @param reloads - A count raised to load again, such as after a removal.
 * @returns The latest view; undefined until the first load, and offline
 *   before it. A load that fails keeps the earlier view.
 */
export function useBrandingLoad<T>(
  load: (backend: Backend) => Promise<T>,
  reloads = 0,
): T | undefined {
  const { backend, online, connected } = useWorkspace();
  const version = useWorkspace((x) => profileVersion(x.snapshot));
  const live = online && connected;
  const [view, setView] = useState<T>();
  useEffect(() => {
    if (!live || !backend) return;
    let cancelled = false;
    load(backend).then(
      (next) => !cancelled && setView(next),
      // Not an administrator, or the connection dropped: the view waits for
      // the next load, and the forms show any refusal themselves.
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [backend, live, version, load, reloads]);
  return view;
}

/**
 * The repair for a stored branding that cannot be read: a note and a reset
 * to the defaults, sent against the damaged version. Its status stays
 * mounted, so the result is announced after the note goes.
 *
 * @param props.record - From {@link useBrandingRecord}; the note shows only
 *   when it is damaged, offline too, with the reset locked.
 * @returns The note and its reset, when damaged, and the status.
 */
export function BrandingRepair({ record }: { record?: BrandingRecord }) {
  const { backend, online, connected } = useWorkspace();
  const [status, setStatus] = useState("");
  const damaged = record?.damaged ? record : undefined;
  async function reset(version: number) {
    setStatus("");
    if (!backend) throw new Error(RECONNECT);
    await backend.branding({ command: { kind: "reset" }, version });
    setStatus("Branding reset to the defaults.");
  }
  return (
    <div className="set-look-repair">
      {damaged && (
        <>
          <p role="alert">{DAMAGED}</p>
          <AsyncForm
            submitLabel="Reset to the defaults"
            disabled={!(online && connected)}
            onSubmit={() => reset(damaged.version)}
          >
            {null}
          </AsyncForm>
        </>
      )}
      <p role="status" className="set-hint set-live set-look-status">
        {status}
      </p>
    </div>
  );
}

/**
 * The logo, icon and default aircraft photo rows: each shows the current
 * image, takes a new one prepared in the browser, and returns to the
 * standard look by command.
 *
 * @param props.damaged - Whether the stored branding cannot be read: every
 *   form is then locked until the reset.
 * @returns The rows. An upload appends a branding version with one
 *   change-log row and says so, or says "No changes to save."; offline,
 *   every form is read-only.
 * @throws {Error} To the form, when the prepared file is over its byte
 *   limit: "This image has too much detail for a logo. …" or "… for an
 *   icon. …"; for the photo, "This browser saves photos at full quality,
 *   …" when the browser made a PNG, otherwise "This photo has
 *   too much detail to upload. …"
 */
export function LookImages({ damaged = false }: { damaged?: boolean }) {
  const { backend, online, connected, demo } = useWorkspace();
  const s = useWorkspace((x) => x.snapshot);
  const live = online && connected && !damaged;
  const actions = useLookActions(backend, profileVersion(s));
  const branding = brandingOf(s ?? {});
  return (
    <>
      <LogoRow disabled={!live} actions={actions} />
      <IconsRow
        disabled={!live}
        actions={actions}
        iconSrc={currentIconSrc(s, demo)}
        accentFill={ACCENT_PALETTES[branding.accent].light.blueFill}
      />
      <PhotoRow disabled={!live} actions={actions} />
      {demo && (
        <p className="set-hint">
          The demo keeps the standard icons and sign-in screen.
        </p>
      )}
      <p role="status" className="set-hint set-live set-look-status">
        {actions.status}
      </p>
    </>
  );
}

type LookActions = ReturnType<typeof useLookActions>;

function LogoRow({
  disabled,
  actions,
}: {
  disabled: boolean;
  actions: LookActions;
}) {
  const appName = useInstallAppName();
  const logo = useBrandingImageSrc("logo");
  return (
    <section className="set-look-image" aria-labelledby="look-logo">
      <h3 id="look-logo">Logo</h3>
      <p className="set-hint">
        Anyone who opens the app&apos;s address sees it.
      </p>
      {logo ? (
        <Wordmark name={appName} logo={logo} className="set-look-preview" />
      ) : (
        <p>No logo: the app shows the organization&apos;s name.</p>
      )}
      <AsyncForm
        submitLabel="Upload logo"
        disabled={disabled}
        onSubmit={actions.uploadLogo}
      >
        <Field label="Logo image">
          <input type="file" name="logo" accept={IMAGE_TYPES} required />
        </Field>
      </AsyncForm>
      {logo && (
        <AsyncForm
          submitLabel="Remove logo"
          disabled={disabled}
          onSubmit={() =>
            actions.command({ kind: "removeLogo" }, "Logo removed.")
          }
        >
          {null}
        </AsyncForm>
      )}
    </section>
  );
}

function IconsRow(props: {
  disabled: boolean;
  actions: LookActions;
  iconSrc: string;
  accentFill: string;
}) {
  const { disabled, actions } = props;
  const uploaded = props.iconSrc !== STANDARD_ICON;
  return (
    <section className="set-look-image" aria-labelledby="look-icons">
      <h3 id="look-icons">Icons</h3>
      <p className="set-hint">
        iPhones keep the icon they were installed with.
      </p>
      <img
        src={props.iconSrc}
        alt="The current icon"
        width={ICON_PREVIEW_SIZE}
        height={ICON_PREVIEW_SIZE}
        className="set-look-icon"
      />
      <AsyncForm
        submitLabel="Upload icons"
        disabled={disabled}
        onSubmit={(data) => actions.uploadIcons(data, props.accentFill)}
      >
        <Field label="Icon image">
          <input type="file" name="icon" accept={IMAGE_TYPES} required />
        </Field>
        <IconBackgrounds />
      </AsyncForm>
      {uploaded && (
        <AsyncForm
          submitLabel="Use the standard icons"
          disabled={disabled}
          onSubmit={() =>
            actions.command(
              { kind: "defaultIcons" },
              "Standard icons restored.",
            )
          }
        >
          {null}
        </AsyncForm>
      )}
    </section>
  );
}

function PhotoRow({
  disabled,
  actions,
}: {
  disabled: boolean;
  actions: LookActions;
}) {
  const photo = useBrandingImageSrc("aircraftPhoto");
  return (
    <section className="set-look-image" aria-labelledby="look-photo">
      <h3 id="look-photo">Default aircraft photo</h3>
      <p className="set-hint">
        Shown for aircraft without their own photo. Anyone who opens the
        app&apos;s address can see it.
      </p>
      <AircraftArt
        width={PHOTO_PREVIEW_WIDTH}
        alt="The current default aircraft photo"
      />
      <AsyncForm
        submitLabel="Upload photo"
        disabled={disabled}
        onSubmit={actions.uploadPhoto}
      >
        <Field label="Photo image">
          <input type="file" name="photo" accept={IMAGE_TYPES} required />
        </Field>
      </AsyncForm>
      {photo && (
        <AsyncForm
          submitLabel="Use the original"
          disabled={disabled}
          onSubmit={() =>
            actions.command(
              { kind: "defaultAircraftPhoto" },
              "Original photo restored.",
            )
          }
        >
          {null}
        </AsyncForm>
      )}
    </section>
  );
}

function IconBackgrounds() {
  return (
    <fieldset className="set-look-backgrounds">
      <legend>Background</legend>
      {ICON_SOURCES.map((mode) => (
        <label key={mode} className="set-accent">
          <input
            type="radio"
            name="background"
            value={mode}
            defaultChecked={mode === "white"}
          />
          {BACKGROUNDS[mode]}
        </label>
      ))}
    </fieldset>
  );
}

// Every change names the profile's branding version, so a form opened
// before someone else's change is refused as stale.
function useLookActions(backend: Backend | null, version: number) {
  const [status, setStatus] = useState("");
  async function send(
    save: (source: Backend) => Promise<{ version: number }>,
    done: string,
  ) {
    setStatus("");
    if (!backend) throw new Error(RECONNECT);
    const saved = await save(backend);
    setStatus(saved.version === version ? NO_CHANGES : done);
  }
  // Prepared and checked inside the save, after the last result is cleared.
  const upload = (
    kind: BrandImageKind,
    prepare: () => Promise<File[]>,
    done: string,
    source?: IconMode,
  ) =>
    send(async (b) => {
      const files = await assertUploadable(kind, await prepare());
      return b.uploadBrandingImages({ kind, files, version, source });
    }, done);
  const uploadLogo = (data: FormData) =>
    upload("logo", () => prepareOne(prepareLogo, data, "logo"), "Logo saved.");
  function uploadIcons(data: FormData, accentFill: string) {
    const mode = backgroundOf(data);
    const prepare = () => prepareIcons(fileOf(data, "icon"), mode, accentFill);
    return upload("icons", prepare, "Icons saved.", mode);
  }
  const uploadPhoto = (data: FormData) =>
    upload(
      "aircraftPhoto",
      () => prepareOne(prepareAircraftPhoto, data, "photo"),
      "Photo saved.",
    );
  const command = (c: BrandingCommand, done: string) =>
    send((b) => b.branding({ command: c, version }), done);
  return { status, uploadLogo, uploadIcons, uploadPhoto, command };
}

// The same rules the server applies, so a refusal comes before the upload.
async function assertUploadable(
  kind: BrandImageKind,
  files: File[],
): Promise<File[]> {
  const tooLarge = files.find((f) => f.size > MAX_BYTES[kind]);
  if (tooLarge) throw new Error(tooDetailed(kind, tooLarge));
  const read = await Promise.all(
    files.map(async (f) => ({ type: f.type, bytes: await f.arrayBuffer() })),
  );
  assertBrandImages(kind, read);
  return files;
}

function tooDetailed(kind: BrandImageKind, file: File): string {
  if (kind !== "aircraftPhoto") return TOO_DETAILED[kind];
  return file.type === "image/png" ? PHOTO_SAVED_LOSSLESS : PHOTO_TOO_DETAILED;
}

async function prepareOne(
  prepare: (file: File) => Promise<File>,
  data: FormData,
  name: string,
): Promise<File[]> {
  return [await prepare(fileOf(data, name))];
}

function fileOf(data: FormData, name: string): File {
  const file = data.get(name);
  if (!(file instanceof File) || file.size === 0) throw new Error(NO_FILE);
  return file;
}

function backgroundOf(data: FormData): IconMode {
  return (
    ICON_SOURCES.find((mode) => mode === value(data, "background")) ?? "white"
  );
}

function profileVersion(
  s: Pick<Snapshot, "installProfile"> | null | undefined,
) {
  return s?.installProfile?.versions?.branding ?? 0;
}

function readBrandingRecord(backend: Backend): Promise<BrandingRecord> {
  return backend.brandingRecord();
}

// The Worker serves the uploaded set at the bundled icons' paths; the demo
// has no Worker, so it shows its own copy.
function currentIconSrc(s: Snapshot | null | undefined, demo: boolean): string {
  const icons = brandingOf(s ?? {}).icons;
  if (!icons) return STANDARD_ICON;
  if (!demo) return `${STANDARD_ICON}?v=${icons.version}`;
  const copy = s?.brandingFiles?.find(
    (f) =>
      f.kind === "icons" &&
      f.assetVersion === icons.version &&
      f.file === PREVIEW_ICON_FILE,
  );
  return copy?.url ?? STANDARD_ICON;
}
