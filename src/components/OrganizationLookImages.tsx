/**
 * Responsibility: The Look block's logo and icon rows, and the reset that
 *   repairs a stored branding that cannot be read.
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
  assertBrandImages,
  ICON_MAX_BYTES,
  LOGO_MAX_BYTES,
} from "../domain/brandingImages";
import type { Snapshot } from "../domain/model";
import { useBrandingImageSrc } from "./brandingImages";
import { Wordmark } from "./design";
import { useInstallAppName } from "./installBranding";
import { AsyncForm, value } from "./ui";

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

type ImageKind = "logo" | "icons";

// A photo re-encoded as a lossless PNG outgrows these limits; the user chose
// neither the format nor the size, so only a simpler image helps.
const TOO_DETAILED: Readonly<Record<ImageKind, string>> = {
  logo: `This image has too much detail for a logo. ${SIMPLER_IMAGE}`,
  icons: `This image has too much detail for an icon. ${SIMPLER_IMAGE}`,
};
const MAX_BYTES: Readonly<Record<ImageKind, number>> = {
  logo: LOGO_MAX_BYTES,
  icons: ICON_MAX_BYTES,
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
  const { backend, online, connected } = useWorkspace();
  const version = useWorkspace((x) => profileVersion(x.snapshot));
  const live = online && connected;
  const [record, setRecord] = useState<BrandingRecord>();
  useEffect(() => {
    if (!live || !backend) return;
    let cancelled = false;
    backend.brandingRecord().then(
      (next) => !cancelled && setRecord(next),
      // Not an administrator, or the connection dropped: the note waits for
      // the next load, and the accent form shows any refusal itself.
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [backend, live, version]);
  return record;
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
 * The logo and icon rows: each shows the uploaded image, takes a new one
 * prepared in the browser, and returns to the standard look by command.
 *
 * @param props.damaged - Whether the stored branding cannot be read: every
 *   form is then locked until the reset.
 * @returns The rows. An upload appends a branding version with one
 *   change-log row and says so, or says "No changes to save."; offline,
 *   every form is read-only.
 * @throws {Error} To the form: "This image has too much detail for a logo.
 *   …" or "… for an icon. …" when the prepared PNG is over its byte limit.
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
        <label>
          Logo image
          <input type="file" name="logo" accept={IMAGE_TYPES} required />
        </label>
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
        <label>
          Icon image
          <input type="file" name="icon" accept={IMAGE_TYPES} required />
        </label>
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

function IconBackgrounds() {
  return (
    <fieldset className="set-look-backgrounds">
      <legend>Background</legend>
      {ICON_SOURCES.map((mode) => (
        <label key={mode}>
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
  async function uploadLogo(data: FormData) {
    setStatus("");
    const logo = await prepareLogo(fileOf(data, "logo"));
    await assertUploadable("logo", [logo]);
    await send(
      (b) => b.uploadBrandingImages({ kind: "logo", files: [logo], version }),
      "Logo saved.",
    );
  }
  async function uploadIcons(data: FormData, accentFill: string) {
    setStatus("");
    const mode = backgroundOf(data);
    const files = await prepareIcons(fileOf(data, "icon"), mode, accentFill);
    await assertUploadable("icons", files);
    await send(
      (b) =>
        b.uploadBrandingImages({ kind: "icons", files, version, source: mode }),
      "Icons saved.",
    );
  }
  const command = (c: BrandingCommand, done: string) =>
    send((b) => b.branding({ command: c, version }), done);
  return { status, uploadLogo, uploadIcons, command };
}

// The same rules the server applies, so a refusal comes before the upload.
async function assertUploadable(kind: ImageKind, files: File[]) {
  if (files.some((f) => f.size > MAX_BYTES[kind]))
    throw new Error(TOO_DETAILED[kind]);
  const read = await Promise.all(
    files.map(async (f) => ({ type: f.type, bytes: await f.arrayBuffer() })),
  );
  assertBrandImages(kind, read);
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
