/**
 * Responsibility: Pins the Look block's replaced images: the list with its
 *   warning copy, removal with a reason against the version the list was
 *   read at, the note on rows held back, the removed and unreadable
 *   versions, and offline behavior.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/OrganizationLookRemoval.tsx,
 *   src/domain/brandingRemoval.ts (type), react-dom/server.
 *
 * Server rendering keeps no state and runs no effects, so a react mock keeps
 * useState values in call order and runs each effect at once, and the
 * forms' props are captured by their submit labels.
 */
// @vitest-environment node
import { createElement as h, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import { ReplacedImages } from "./OrganizationLookRemoval";
import type { BrandingImages } from "../domain/brandingRemoval";

type FormProps = {
  onSubmit: (data: FormData) => Promise<void>;
  disabled?: boolean;
  submitLabel?: string;
  children: ReactNode;
};

const WARNING =
  "Removing deletes the file here. Copies already on devices or in saved PDFs stay where they are.";
const HELD_BACK =
  "Only images among the newest 400 uploaded files are listed. Older ones appear here as newer ones are removed.";
const AT = Date.UTC(2026, 11, 3, 15, 30);

const hooks = vi.hoisted(() => ({
  states: [] as unknown[],
  next: 0,
  forms: {} as Record<string, FormProps>,
  workspace: {} as Record<string, unknown>,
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

let backend: Record<string, ReturnType<typeof vi.fn>>;
let images: BrandingImages;

beforeEach(() => {
  hooks.states = [];
  hooks.forms = {};
  images = {
    version: 3,
    current: { accent: "cobalt", logo: "bbbbbbbbbbbbbbbb" },
    replaced: [
      {
        assetId: "asset-1",
        kind: "logo",
        assetVersion: "aaaaaaaaaaaaaaaa",
        uploadedAt: AT,
        uploadedBy: "Ada Admin",
      },
    ],
    removed: [
      {
        kind: "aircraftPhoto",
        assetVersion: "cccccccccccccccc",
        at: AT,
        by: "Ada Admin",
        reason: "A person in the photo",
      },
    ],
    damaged: [],
    truncated: false,
  };
  backend = {
    brandingImages: vi.fn(async () => images),
    removeBrandingImage: vi.fn(async () => ({ version: 5 })),
  };
  hooks.workspace = {
    snapshot: { installProfile: { versions: { branding: 4 } } },
    backend,
    online: true,
    connected: true,
  };
});

function render(component: () => ReactNode = () => h(ReplacedImages)) {
  hooks.next = 0;
  return renderToStaticMarkup(h(component));
}

async function loaded() {
  render();
  await vi.waitFor(() => expect(render()).toContain("Ada Admin"));
  return render();
}

function reason(text: string) {
  const data = new FormData();
  data.set("reason", text);
  return data;
}

it("lists replaced and removed images under the warning", async () => {
  const html = await loaded();
  expect(html).toContain(WARNING);
  expect(html).toContain("Logo uploaded");
  expect(html).toContain("Default aircraft photo removed");
  expect(html).toContain("A person in the photo");
  expect(Object.keys(hooks.forms)).toEqual(["Remove image"]);
  expect(hooks.forms["Remove image"].disabled).toBe(false);
});

// The mock runs every effect on every render, so the reload after a removal
// is pinned in the browser spec instead.
// The profile here is at version 4, newer than the list: the removal sends
// the list's version, so the server refuses it as stale.
it("removes an image with its reason against the version the list was read at", async () => {
  await loaded();
  await hooks.forms["Remove image"].onSubmit(reason("Old mark"));
  expect(backend.removeBrandingImage).toHaveBeenCalledWith({
    assetId: "asset-1",
    reason: "Old mark",
    version: 3,
  });
  expect(render()).toContain("Image removed.");
});

it("says when older images were held back from the list, and only then", async () => {
  expect(await loaded()).not.toContain(HELD_BACK);
  images.truncated = true;
  expect(render()).toContain(HELD_BACK);
});

it("says when nothing has been replaced", async () => {
  images.replaced = [];
  const html = await loaded();
  expect(html).toContain("No replaced images.");
  expect(hooks.forms).toEqual({});
});

it("names a version that cannot be read", async () => {
  images.damaged = [{ version: 6, at: AT, by: "Ada Admin" }];
  const html = await loaded();
  expect(html).toContain("Branding version 6");
  expect(html).toContain("cannot be read");
});

it("asks nothing offline and shows no list before one has loaded", () => {
  hooks.workspace.online = false;
  expect(render()).toBe("");
  expect(backend.brandingImages).not.toHaveBeenCalled();
});

it("keeps a loaded list offline with removal locked", async () => {
  await loaded();
  hooks.workspace.online = false;
  render();
  expect(hooks.forms["Remove image"].disabled).toBe(true);
});
