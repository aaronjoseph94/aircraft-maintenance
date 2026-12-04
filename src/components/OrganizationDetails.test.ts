/**
 * Responsibility: Pins Settings → Organization's Details block: it loads the
 *   administrators' full read, shows each field's purpose, stays read-only
 *   offline, until the record loads and after a failed load, saves against
 *   the loaded version (a damaged record's too) with the contact kept, keeps
 *   a save whose read-back fails, and says when a save changed nothing.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/OrganizationDetails.tsx, react-dom/server,
 *   src/domain (organization, rejection).
 *
 * Server rendering keeps no state and runs no effects, so a react mock keeps
 * useState values in call order and collects effects, and the form is
 * captured with the address fields' value: a test renders, runs the
 * effects, acts, and renders again. The
 * stale-save dialog itself is pinned in tests/e2e/organization.spec.ts.
 */
// @vitest-environment node
import { createElement as h, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  organizationSchema,
  type OrganizationRecord,
} from "../domain/organization";
import { StaleRecordRejection } from "../domain/rejection";
import { OrganizationDetails } from "./OrganizationDetails";

type FormProps = {
  onSubmit: (data: FormData) => Promise<void>;
  disabled?: boolean;
  children: ReactNode;
};

const hooks = vi.hoisted(() => ({
  states: [] as unknown[],
  next: 0,
  effects: [] as (() => unknown)[],
  form: undefined as undefined | FormProps,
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
    useEffect: (effect: () => unknown) => {
      hooks.effects.push(effect);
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
// The address fields keep their own state from the first render, which the
// call-order mock would carry across the remount a loaded record causes; the
// value they are given is what the block decides.
vi.mock("./AddressFields", () => ({
  AddressFields: (props: { name: string; value?: unknown }) =>
    h("input", {
      type: "hidden",
      name: props.name,
      value: JSON.stringify(props.value),
    }),
}));
vi.mock("../data/store", () => ({
  useWorkspace: (select?: (state: unknown) => unknown) =>
    select ? select(hooks.workspace) : hooks.workspace,
}));

const SKYLINE = organizationSchema.parse({
  name: "Skyline Aviation",
  shortName: "Skyline",
  website: "https://skyline.example",
  certificateNumber: "SKY123",
  address: {
    organization: "Skyline Aviation",
    street: "1 Hangar Way",
    city: "Wichita",
    region: "KS",
    postalCode: "67209",
    country: "US",
    contactName: "Pat Doe",
    email: "pat@skyline.example",
    phone: "316 555 0100",
  },
});
const RECORD: OrganizationRecord = {
  organization: SKYLINE,
  version: 3,
  savedAt: Date.UTC(2026, 11, 1),
  savedBy: "Alex Admin",
  damaged: false,
};

let backend: {
  organizationRecord: ReturnType<typeof vi.fn>;
  saveOrganization: ReturnType<typeof vi.fn>;
};

beforeEach(() => {
  hooks.states = [];
  hooks.form = undefined;
  backend = {
    organizationRecord: vi.fn(async () => RECORD),
    saveOrganization: vi.fn(async () => ({ version: 4 })),
  };
  hooks.workspace = {
    snapshot: { installProfile: {} },
    backend,
    online: true,
    connected: true,
  };
});

function render() {
  hooks.next = 0;
  hooks.effects = [];
  return renderToStaticMarkup(h(OrganizationDetails));
}

// Renders, runs the effects (the load), lets their promises settle, and
// renders again.
async function renderLoaded() {
  render();
  for (const effect of hooks.effects) effect();
  await flush();
  return render();
}

async function flush() {
  for (let n = 0; n < 5; n++) await Promise.resolve();
}

function formData(name = SKYLINE.name) {
  const data = new FormData();
  data.set("name", name);
  data.set("shortName", SKYLINE.shortName ?? "");
  data.set("website", SKYLINE.website);
  data.set("certificateNumber", SKYLINE.certificateNumber ?? "");
  data.set("address", JSON.stringify(SKYLINE.address));
  return data;
}

describe("OrganizationDetails", () => {
  it("loads the full record, contact included, and shows each field's purpose", async () => {
    const html = await renderLoaded();
    expect(backend.organizationRecord).toHaveBeenCalledOnce();
    expect(html).toContain('id="organization-details"');
    expect(html).toContain("Pat Doe");
    expect(html).toContain(
      "The organization&#x27;s full name, shown on About these records and records packages.",
    );
    expect(html).toContain(
      "Optional. The operator certificate number, if the organization holds one; shown after the name on About these records and records packages.",
    );
    expect(html).toContain(
      "The contact name, email and phone are seen only by system administrators.",
    );
    expect(html).toContain("Last saved by Alex Admin");
    expect(hooks.form?.disabled).toBe(false);
  });

  it("is read-only offline with 'Reconnect to change.', and loads nothing", async () => {
    hooks.workspace.online = false;
    const html = await renderLoaded();
    expect(html).toContain("Reconnect to change.");
    expect(hooks.form?.disabled).toBe(true);
    expect(backend.organizationRecord).not.toHaveBeenCalled();
  });

  it("stays read-only until the full record loads, so a save never drops the contact", () => {
    const html = render();
    expect(hooks.form?.disabled).toBe(true);
    expect(html).not.toContain("Reconnect to change.");
  });

  it("saves the whole organization against the loaded version, then reloads it", async () => {
    await renderLoaded();
    await hooks.form!.onSubmit(formData("Skyline Air"));
    expect(backend.saveOrganization).toHaveBeenCalledWith({
      organization: { ...SKYLINE, name: "Skyline Air" },
      version: 3,
    });
    expect(backend.organizationRecord).toHaveBeenCalledTimes(2);
    expect(render()).toMatch(
      /<p role="status"[^>]*>Organization details saved\.<\/p>/,
    );
  });

  it("keeps a save and its new version when reading it back fails", async () => {
    await renderLoaded();
    backend.organizationRecord.mockRejectedValue(new Error("Offline"));
    await hooks.form!.onSubmit(formData("Skyline Air"));
    expect(render()).toContain("Organization details saved.");
    backend.saveOrganization.mockResolvedValue({ version: 5 });
    await hooks.form!.onSubmit(formData("Skyline Air Charter"));
    expect(backend.saveOrganization).toHaveBeenLastCalledWith(
      expect.objectContaining({ version: 4 }),
    );
  });

  it("opens a damaged record as an empty form that saves against its version", async () => {
    backend.organizationRecord.mockResolvedValue({
      organization: null,
      version: 5,
      savedAt: RECORD.savedAt,
      damaged: true,
    });
    const html = await renderLoaded();
    expect(html).toContain("The saved details cannot be read.");
    expect(hooks.form?.disabled).toBe(false);
    await hooks.form!.onSubmit(formData());
    expect(backend.saveOrganization).toHaveBeenCalledWith({
      organization: SKYLINE,
      version: 5,
    });
  });

  it("shows a failed load as an alert and stays read-only", async () => {
    backend.organizationRecord.mockRejectedValue(new Error("Server down"));
    const html = await renderLoaded();
    expect(html).toMatch(/<p role="alert" class="error">Server down<\/p>/);
    expect(hooks.form?.disabled).toBe(true);
  });

  it("clears a failed load's alert once a later load succeeds", async () => {
    backend.organizationRecord.mockRejectedValueOnce(new Error("Server down"));
    await renderLoaded();
    const html = await renderLoaded();
    expect(html).not.toContain('role="alert"');
    expect(hooks.form?.disabled).toBe(false);
  });

  it("tells the administrator 'No changes to save.' when the version did not move", async () => {
    backend.saveOrganization.mockResolvedValue({ version: 3 });
    await renderLoaded();
    await hooks.form!.onSubmit(formData());
    expect(render()).toContain("No changes to save.");
    expect(backend.organizationRecord).toHaveBeenCalledOnce();
  });

  it("reads the newest full record when a save is refused as stale", async () => {
    backend.saveOrganization.mockRejectedValue(
      new StaleRecordRejection("organization", 4),
    );
    await renderLoaded();
    await hooks.form!.onSubmit(formData("Skyline Air"));
    expect(backend.organizationRecord).toHaveBeenCalledTimes(2);
  });

  it("refuses a form without a name before anything is sent", async () => {
    await renderLoaded();
    await expect(hooks.form!.onSubmit(formData(""))).rejects.toThrow();
    expect(backend.saveOrganization).not.toHaveBeenCalled();
  });
});
