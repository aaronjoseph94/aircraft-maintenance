/**
 * Responsibility: Pins the Look block's images and repair: the logo, icon
 *   and default aircraft photo rows with their copy and the uploaded images
 *   as previews, uploads
 *   prepared in the browser and checked by the server's rules before they
 *   are sent, removal, the standard icons and the original photo, and the
 *   reset offered only
 *   when the stored branding cannot be read.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/OrganizationLookImages.tsx,
 *   src/domain/accentPalettes.ts, react-dom/server,
 *   tests/fixtures/brandImages.ts.
 *
 * Server rendering keeps no state and runs no effects, so a react mock keeps
 * useState values in call order and runs each effect at once, and the
 * forms' props are captured by their submit labels.
 */
// @vitest-environment node
import { createElement as h, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ACCENT_PALETTES } from "../domain/accentPalettes";
import {
  BrandingRepair,
  LookImages,
  useBrandingRecord,
} from "./OrganizationLookImages";
import type { BrandingRecord } from "../domain/branding";
import {
  AIRCRAFT_PHOTO_MAX_BYTES,
  ICON_MAX_BYTES,
  LOGO_MAX_BYTES,
} from "../domain/brandingImages";
import { pngOf, webpFileOf } from "../../tests/fixtures/brandImages";

type FormProps = {
  onSubmit: (data: FormData) => Promise<void>;
  disabled?: boolean;
  submitLabel?: string;
  children: ReactNode;
};

const LOGO_SRC = "/brand/logo?v=0123456789abcdef";
const ICONS = { version: "fedcba9876543210", source: "white" };
const PHOTO_SRC = "/brand/aircraft?v=00112233445566ff";
const BUNDLED_PHOTO = "/branding/aircraft.webp";

const hooks = vi.hoisted(() => ({
  states: [] as unknown[],
  next: 0,
  forms: {} as Record<string, FormProps>,
  workspace: {} as Record<string, unknown>,
  logoSrc: undefined as string | undefined,
  photoSrc: undefined as string | undefined,
  prepared: {
    logo: vi.fn(),
    icons: vi.fn(),
    photo: vi.fn(),
  },
}));
vi.mock("react", async (importOriginal) => {
  const react = await importOriginal<typeof import("react")>();
  return {
    ...react,
    useEffect: (effect: () => unknown) => void effect(),
    useState: (initial: unknown) => {
      const slot = hooks.next++;
      if (!(slot in hooks.states))
        hooks.states[slot] =
          typeof initial === "function" ? initial() : initial;
      const set = (update: unknown) => {
        hooks.states[slot] =
          typeof update === "function" ? update(hooks.states[slot]) : update;
      };
      return [hooks.states[slot], set];
    },
  };
});
vi.mock("./ui", async (importOriginal) => {
  const ui = await importOriginal<typeof import("./ui")>();
  return {
    ...ui,
    AsyncForm: (props: FormProps) => {
      hooks.forms[props.submitLabel ?? "Save"] = props;
      return h(
        "form",
        { "data-label": props.submitLabel, "data-disabled": !!props.disabled },
        [props.children],
      );
    },
  };
});
vi.mock("../data/store", () => ({
  useWorkspace: (select?: (state: unknown) => unknown) =>
    select ? select(hooks.workspace) : hooks.workspace,
}));
vi.mock("./brandingImages", () => ({
  useBrandingImageSrc: (kind: string) =>
    kind === "logo" ? hooks.logoSrc : hooks.photoSrc,
}));
vi.mock("./installBranding", () => ({
  useInstallAppName: () => "Skyline Aviation",
}));
vi.mock("../data/brandingImages", () => ({
  prepareLogo: hooks.prepared.logo,
  prepareIcons: hooks.prepared.icons,
  prepareAircraftPhoto: hooks.prepared.photo,
}));

let backend: Record<string, ReturnType<typeof vi.fn>>;

function png(bytes: ArrayBuffer, name: string) {
  return new File([bytes], name, { type: "image/png" });
}

const iconFiles = () =>
  [192, 512, 512, 180].map((size, i) =>
    png(
      pngOf(size, size),
      ["192.png", "512.png", "maskable-512.png", "apple-touch.png"][i],
    ),
  );

beforeEach(() => {
  hooks.states = [];
  hooks.forms = {};
  hooks.logoSrc = LOGO_SRC;
  hooks.photoSrc = PHOTO_SRC;
  hooks.prepared.logo.mockReset();
  hooks.prepared.icons.mockReset();
  hooks.prepared.photo.mockReset();
  hooks.prepared.photo.mockResolvedValue(
    new File([webpFileOf("VP8 ", 1280, 500)], "aircraft.webp", {
      type: "image/webp",
    }),
  );
  hooks.prepared.logo.mockResolvedValue(png(pngOf(300, 100), "logo.png"));
  hooks.prepared.icons.mockResolvedValue(iconFiles());
  backend = {
    branding: vi.fn(async () => ({ version: 5 })),
    uploadBrandingImages: vi.fn(async () => ({ version: 5 })),
    brandingRecord: vi.fn(async () => ({
      value: { accent: "cobalt" },
      version: 7,
      damaged: false,
    })),
  };
  hooks.workspace = {
    snapshot: {
      installProfile: {
        branding: {
          accent: "plum",
          logo: "0123456789abcdef",
          icons: ICONS,
          aircraftPhoto: "00112233445566ff",
        },
        versions: { branding: 4 },
      },
    },
    backend,
    online: true,
    connected: true,
    demo: false,
  };
});

function render(component: () => ReactNode = () => h(LookImages)) {
  hooks.next = 0;
  return renderToStaticMarkup(h(component));
}

function chosen(name: string, file: File, extra: Record<string, string> = {}) {
  const data = new FormData();
  data.set(name, file);
  for (const [key, value] of Object.entries(extra)) data.set(key, value);
  return data;
}

const source = () => new File(["source"], "source.jpg", { type: "image/jpeg" });

describe("LookImages", () => {
  it("shows the uploaded logo and icons with their rows' copy", () => {
    const html = render();
    expect(html).toContain("Anyone who opens the app&#x27;s address sees it.");
    expect(html).toContain("iPhones keep the icon they were installed with.");
    expect(html).toContain(`src="${LOGO_SRC}" alt="Skyline Aviation"`);
    expect(html).toContain(
      `src="/icons/192.png?v=${ICONS.version}" alt="The current icon"`,
    );
    expect(Object.keys(hooks.forms)).toEqual([
      "Upload logo",
      "Remove logo",
      "Upload icons",
      "Use the standard icons",
      "Upload photo",
      "Use the original",
    ]);
    expect(html).not.toContain("The demo keeps");
  });

  it("puts each image's label above its file field, and the icon backgrounds in 44px choices", () => {
    const html = render();
    for (const label of ["Logo image", "Icon image", "Photo image"])
      expect(html).toMatch(
        new RegExp(
          `<div class="field"><label for="[^"]+">${label}</label><input type="file"`,
        ),
      );
    expect(
      html.match(/<label class="set-accent"><input type="radio"/g),
    ).toHaveLength(3);
    expect(html).toContain("<legend>Background</legend>");
  });

  it("offers no removal without a logo, icons or photo, and shows the standard ones", () => {
    hooks.logoSrc = undefined;
    hooks.photoSrc = undefined;
    hooks.workspace.snapshot = {
      installProfile: {
        branding: { accent: "plum" },
        versions: { branding: 4 },
      },
    };
    const html = render();
    expect(html).toContain(
      "No logo: the app shows the organization&#x27;s name.",
    );
    expect(html).toContain('src="/icons/192.png" alt="The current icon"');
    expect(html).toContain(`src="${BUNDLED_PHOTO}"`);
    expect(Object.keys(hooks.forms)).toEqual([
      "Upload logo",
      "Upload icons",
      "Upload photo",
    ]);
  });

  it("shows the demo's uploaded icon and says the demo keeps the standard ones", () => {
    hooks.workspace.demo = true;
    (hooks.workspace.snapshot as Record<string, unknown>).brandingFiles = [
      {
        kind: "icons",
        assetVersion: ICONS.version,
        file: "192.png",
        url: "data:image/png;base64,AA==",
      },
    ];
    const html = render();
    expect(html).toContain(
      'src="data:image/png;base64,AA==" alt="The current icon"',
    );
    expect(html).toContain(
      "The demo keeps the standard icons and sign-in screen.",
    );
  });

  it("is read-only offline", () => {
    hooks.workspace.online = false;
    render();
    for (const form of Object.values(hooks.forms))
      expect(form.disabled).toBe(true);
  });

  it("prepares the logo, then uploads it against the profile's branding version", async () => {
    render();
    const file = source();
    await hooks.forms["Upload logo"].onSubmit(chosen("logo", file));
    expect(hooks.prepared.logo).toHaveBeenCalledWith(file);
    const prepared = await hooks.prepared.logo.mock.results[0].value;
    expect(backend.uploadBrandingImages).toHaveBeenCalledWith({
      kind: "logo",
      files: [prepared],
      version: 4,
    });
    expect(render()).toContain("Logo saved.");
  });

  it("refuses a prepared logo the server would refuse, before sending it", async () => {
    hooks.prepared.logo.mockResolvedValue(
      new File(["<svg/>"], "logo.png", { type: "image/png" }),
    );
    render();
    await expect(
      hooks.forms["Upload logo"].onSubmit(chosen("logo", source())),
    ).rejects.toThrow("This file's contents do not match its type.");
    expect(backend.uploadBrandingImages).not.toHaveBeenCalled();
  });

  // The user chose neither the PNG nor its size: a photo re-encoded as a
  // lossless PNG outgrows the limit, and only a simpler image helps.
  it("asks for a simpler image when the prepared logo or an icon is too large", async () => {
    hooks.prepared.logo.mockResolvedValue(
      png(pngOf(10, 10, LOGO_MAX_BYTES + 1), "logo.png"),
    );
    const icons = iconFiles();
    icons[1] = png(pngOf(512, 512, ICON_MAX_BYTES + 1), "512.png");
    hooks.prepared.icons.mockResolvedValue(icons);
    render();
    await expect(
      hooks.forms["Upload logo"].onSubmit(chosen("logo", source())),
    ).rejects.toThrow(
      "This image has too much detail for a logo. Choose a simpler image, such as a logo on a plain background.",
    );
    await expect(
      hooks.forms["Upload icons"].onSubmit(chosen("icon", source())),
    ).rejects.toThrow(
      "This image has too much detail for an icon. Choose a simpler image, such as a logo on a plain background.",
    );
    expect(backend.uploadBrandingImages).not.toHaveBeenCalled();
  });

  it("clears the last result when the next upload is refused", async () => {
    render();
    await hooks.forms["Upload logo"].onSubmit(chosen("logo", source()));
    expect(render()).toContain("Logo saved.");
    hooks.prepared.logo.mockRejectedValue(new Error("Choose a PNG."));
    await expect(
      hooks.forms["Upload logo"].onSubmit(chosen("logo", source())),
    ).rejects.toThrow("Choose a PNG.");
    expect(render()).not.toContain("Logo saved.");
  });

  it("locks every image form while the stored branding cannot be read", () => {
    render(() => h(LookImages, { damaged: true }));
    for (const form of Object.values(hooks.forms))
      expect(form.disabled).toBe(true);
  });

  it("asks for a file when none is chosen", async () => {
    render();
    await expect(
      hooks.forms["Upload logo"].onSubmit(
        chosen("logo", new File([], "", { type: "application/octet-stream" })),
      ),
    ).rejects.toThrow("Choose an image file.");
  });

  it("makes the icons on the chosen background, in the accent's fill, and uploads them", async () => {
    render();
    const file = source();
    await hooks.forms["Upload icons"].onSubmit(
      chosen("icon", file, { background: "accent" }),
    );
    expect(hooks.prepared.icons).toHaveBeenCalledWith(
      file,
      "accent",
      ACCENT_PALETTES.plum.light.blueFill,
    );
    expect(backend.uploadBrandingImages).toHaveBeenCalledWith({
      kind: "icons",
      files: await hooks.prepared.icons.mock.results[0].value,
      version: 4,
      source: "accent",
    });
    expect(render()).toContain("Icons saved.");
  });

  it("removes the logo and returns to the standard icons by command", async () => {
    render();
    await hooks.forms["Remove logo"].onSubmit(new FormData());
    expect(backend.branding).toHaveBeenCalledWith({
      command: { kind: "removeLogo" },
      version: 4,
    });
    expect(render()).toContain("Logo removed.");
    await hooks.forms["Use the standard icons"].onSubmit(new FormData());
    expect(backend.branding).toHaveBeenLastCalledWith({
      command: { kind: "defaultIcons" },
      version: 4,
    });
  });

  it("shows the default aircraft photo with its row's copy", () => {
    const html = render();
    expect(html).toContain(
      "Shown for aircraft without their own photo. Anyone who opens the app&#x27;s address can see it.",
    );
    expect(html).toContain(
      `src="${PHOTO_SRC}" alt="The current default aircraft photo"`,
    );
  });

  it("prepares the photo, then uploads it against the profile's branding version", async () => {
    render();
    const file = source();
    await hooks.forms["Upload photo"].onSubmit(chosen("photo", file));
    expect(hooks.prepared.photo).toHaveBeenCalledWith(file);
    expect(backend.uploadBrandingImages).toHaveBeenCalledWith({
      kind: "aircraftPhoto",
      files: [await hooks.prepared.photo.mock.results[0].value],
      version: 4,
    });
    expect(render()).toContain("Photo saved.");
  });

  // The advice follows the file the browser made: a lossless PNG (from a
  // browser that cannot save WebP) is too large because of the photo's size
  // and detail, so only a smaller, simpler or cropped photo helps there.
  it("asks for a smaller, simpler or cropped photo when this browser made a PNG too large", async () => {
    hooks.prepared.photo.mockResolvedValue(
      png(pngOf(1280, 500, AIRCRAFT_PHOTO_MAX_BYTES + 1), "aircraft.png"),
    );
    render();
    await expect(
      hooks.forms["Upload photo"].onSubmit(chosen("photo", source())),
    ).rejects.toThrow(
      "This browser saves photos at full quality, which makes this one larger than 1 MiB. Choose a smaller or simpler photo, or crop it closer to the aircraft.",
    );
    expect(backend.uploadBrandingImages).not.toHaveBeenCalled();
  });

  it("asks for a simpler or cropped photo when the WebP made is too large", async () => {
    const bytes = webpFileOf("VP8 ", 1280, 500, AIRCRAFT_PHOTO_MAX_BYTES + 2);
    hooks.prepared.photo.mockResolvedValue(
      new File([bytes], "aircraft.webp", { type: "image/webp" }),
    );
    render();
    await expect(
      hooks.forms["Upload photo"].onSubmit(chosen("photo", source())),
    ).rejects.toThrow(
      "This photo has too much detail to upload. Choose a simpler photo, or crop it closer to the aircraft.",
    );
    expect(backend.uploadBrandingImages).not.toHaveBeenCalled();
  });

  it("returns to the bundled photo by command", async () => {
    render();
    await hooks.forms["Use the original"].onSubmit(new FormData());
    expect(backend.branding).toHaveBeenCalledWith({
      command: { kind: "defaultAircraftPhoto" },
      version: 4,
    });
    expect(render()).toContain("Original photo restored.");
  });

  it("says when an upload changed nothing", async () => {
    backend.uploadBrandingImages.mockResolvedValue({ version: 4 });
    render();
    await hooks.forms["Upload logo"].onSubmit(chosen("logo", source()));
    expect(render()).toContain("No changes to save.");
  });
});

describe("BrandingRepair", () => {
  const NOTE = "The saved branding cannot be read. Reset it to the defaults.";
  const DAMAGED: BrandingRecord = {
    value: { accent: "cobalt" },
    version: 7,
    damaged: true,
  };
  const repair = (record?: BrandingRecord) => () =>
    h(BrandingRepair, { record });

  it("offers nothing while the stored branding reads", () => {
    const html = render(repair({ ...DAMAGED, damaged: false }));
    expect(html).not.toContain(NOTE);
    expect(hooks.forms["Reset to the defaults"]).toBeUndefined();
  });

  it("offers the reset against the damaged row's version when it cannot be read", async () => {
    expect(render(repair(DAMAGED))).toContain(NOTE);
    await hooks.forms["Reset to the defaults"].onSubmit(new FormData());
    expect(backend.branding).toHaveBeenCalledWith({
      command: { kind: "reset" },
      version: 7,
    });
  });

  // The record reloads once the reset lands and the note goes; the status
  // stays mounted so a screen reader still announces the result.
  it("keeps saying the branding was reset once the note has gone", async () => {
    render(repair(DAMAGED));
    await hooks.forms["Reset to the defaults"].onSubmit(new FormData());
    const html = render(repair({ ...DAMAGED, damaged: false, version: 8 }));
    expect(html).not.toContain(NOTE);
    expect(html).toContain("Branding reset to the defaults.");
  });

  it("keeps a damaged record loaded before going offline, its reset locked", () => {
    hooks.workspace.online = false;
    expect(render(repair(DAMAGED))).toContain(NOTE);
    expect(hooks.forms["Reset to the defaults"].disabled).toBe(true);
  });
});

describe("useBrandingRecord", () => {
  function Probe() {
    return h("output", null, JSON.stringify(useBrandingRecord() ?? null));
  }

  it("loads the administrators' record when connected", async () => {
    render(Probe);
    await vi.waitFor(() =>
      expect(render(Probe)).toContain("&quot;version&quot;:7"),
    );
  });

  it("asks nothing offline", () => {
    hooks.workspace.online = false;
    render(Probe);
    expect(backend.brandingRecord).not.toHaveBeenCalled();
  });
});
