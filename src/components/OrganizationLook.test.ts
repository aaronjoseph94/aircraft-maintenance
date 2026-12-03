/**
 * Responsibility: Pins Settings → Organization's Look block: the six accent
 *   presets with the current one chosen (the default for an id this release
 *   lacks), the preview in the chosen accent, offline read-only, and a save
 *   against the profile's branding version that says what it did.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/OrganizationLook.tsx (its image rows
 *   mocked), react-dom/server, src/domain/rejection.ts.
 *
 * Server rendering keeps no state and runs no handlers, so a react mock
 * keeps useState values in call order and the form's props are captured. The
 * stale-save dialog itself is pinned in tests/e2e/organization.spec.ts.
 */
// @vitest-environment node
import { createElement as h, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Rejection } from "../domain/rejection";
import { OrganizationLook } from "./OrganizationLook";

type FormProps = {
  onSubmit: (data: FormData) => Promise<void>;
  disabled?: boolean;
  children: ReactNode;
};

const hooks = vi.hoisted(() => ({
  states: [] as unknown[],
  next: 0,
  form: undefined as undefined | FormProps,
  damaged: false,
  workspace: {} as Record<string, unknown>,
}));
vi.mock("react", async (importOriginal) => {
  const react = await importOriginal<typeof import("react")>();
  return {
    ...react,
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
      hooks.form = props;
      return h("form", { "data-disabled": String(!!props.disabled) }, [
        props.children,
      ]);
    },
  };
});
// The image rows, the repair and the replaced images have their own suites.
vi.mock("./OrganizationLookImages", () => ({
  BrandingRepair: () => null,
  LookImages: () => null,
  useBrandingLoad: () => undefined,
  useBrandingRecord: () => ({
    value: { accent: "cobalt" },
    version: 4,
    damaged: hooks.damaged,
  }),
}));
vi.mock("../data/store", () => ({
  useWorkspace: (select?: (state: unknown) => unknown) =>
    select ? select(hooks.workspace) : hooks.workspace,
}));

let backend: { branding: ReturnType<typeof vi.fn> };

beforeEach(() => {
  hooks.states = [];
  hooks.form = undefined;
  hooks.damaged = false;
  backend = { branding: vi.fn(async () => ({ version: 5 })) };
  hooks.workspace = {
    snapshot: profiled("navy", 4),
    backend,
    online: true,
    connected: true,
  };
});

function profiled(accent: string, version: number) {
  return {
    installProfile: { branding: { accent }, versions: { branding: version } },
  };
}

function render() {
  hooks.next = 0;
  return renderToStaticMarkup(h(OrganizationLook));
}

function chosen(accent: string) {
  const data = new FormData();
  data.set("accent", accent);
  return data;
}

// Each radio's markup, in order, as `value:checked`.
function radios(html: string): string[] {
  return [...html.matchAll(/<input type="radio"[^>]*>/g)].map(([tag]) => {
    const value = /value="([^"]+)"/.exec(tag)![1];
    return `${value}:${tag.includes("checked") ? "checked" : ""}`;
  });
}

describe("OrganizationLook", () => {
  it("offers the six presets by name, the current one chosen, with a preview in it", () => {
    const html = render();
    expect(html).toContain('id="organization-look"');
    expect(html).toContain("<legend>Accent color</legend>");
    expect(radios(html)).toEqual([
      "cobalt:",
      "navy:checked",
      "indigo:",
      "violet:",
      "plum:",
      "slate:",
    ]);
    for (const name of ["Cobalt", "Navy", "Indigo", "Violet", "Plum", "Slate"])
      expect(html).toContain(`>${name}</span>`);
    expect(html).toMatch(
      /role="img" aria-label="Preview of Navy: a button, a link and a tab"[^>]*data-accent="navy"/,
    );
    expect(hooks.form?.disabled).toBe(false);
  });

  it("shows an accent id this release lacks as the default", () => {
    hooks.workspace.snapshot = profiled("teal", 2);
    expect(radios(render())[0]).toBe("cobalt:checked");
  });

  it("is read-only offline and says Reconnect to change.", () => {
    hooks.workspace.online = false;
    const html = render();
    expect(html).toContain("Reconnect to change.");
    expect(hooks.form?.disabled).toBe(true);
  });

  // Its save would fail on the unreadable row; the repair note above says
  // to reset first.
  it("locks the accent while the stored branding cannot be read", () => {
    render();
    expect(hooks.form?.disabled).toBe(false);
    hooks.damaged = true;
    render();
    expect(hooks.form?.disabled).toBe(true);
  });

  it("saves the chosen accent against the profile's branding version, and says so", async () => {
    render();
    await hooks.form!.onSubmit(chosen("plum"));
    expect(backend.branding).toHaveBeenCalledWith({
      command: { kind: "accent", accent: "plum" },
      version: 4,
    });
    expect(render()).toContain("Accent color saved.");
  });

  it("says when a save changed nothing", async () => {
    backend.branding.mockResolvedValue({ version: 4 });
    render();
    await hooks.form!.onSubmit(chosen("navy"));
    expect(render()).toContain("No changes to save.");
  });

  it("refuses an accent outside the presets before sending it", async () => {
    render();
    await expect(hooks.form!.onSubmit(chosen("teal"))).rejects.toThrow(
      "Choose one of the accent colors.",
    );
    expect(backend.branding).not.toHaveBeenCalled();
  });

  it("lets a refusal through for the form to show", async () => {
    backend.branding.mockRejectedValue(
      new Rejection("Administrator permission required."),
    );
    render();
    await expect(hooks.form!.onSubmit(chosen("plum"))).rejects.toThrow(
      "Administrator permission required.",
    );
  });
});
