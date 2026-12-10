/**
 * Responsibility: Pins the permission group form's aircraft choice (#34), the
 *   programs it offers, the group it saves, which permissions a read-only
 *   group may tick, the summary before saving, and its Close button.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/PermissionGroupForm.tsx, react-dom/server,
 *   src/data/demo.ts (seed).
 */
// @vitest-environment node
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { demoSnapshot } from "../data/demo";
import { CHOOSE_GROUP_AIRCRAFT } from "../domain/groupAircraft";
import type { GroupAccessReport } from "../domain/groupAccessReview";
import type { Group, Snapshot } from "../domain/model";
import { GroupForm } from "./PermissionGroupForm";

const workspace = vi.hoisted(() => ({ state: {} as Record<string, unknown> }));
const form = vi.hoisted(() => ({
  submit: undefined as undefined | ((data: FormData) => Promise<void>),
  close: undefined as undefined | (() => void),
}));
vi.mock("../data/store", () => ({
  useWorkspace: Object.assign(() => workspace.state, {
    getState: () => workspace.state,
  }),
}));
vi.mock("./ui", async (importOriginal) => {
  const ui = await importOriginal<typeof import("./ui")>();
  return {
    ...ui,
    AsyncForm: (props: Parameters<typeof ui.AsyncForm>[0]) => {
      form.submit = props.onSubmit;
      form.close = props.onClose;
      return ui.AsyncForm(props);
    },
  };
});

let s: Snapshot;
const saveGroup = vi.fn();
const REVIEW = { reason: "no_history", aircraftBefore: [] } as unknown;

beforeEach(() => {
  s = demoSnapshot();
  saveGroup.mockReset();
  const backend = { saveGroup };
  workspace.state = { snapshot: s, backend, online: true, connected: true };
});

function group(overrides: Partial<Group> = {}): Group {
  const programUuid = s.activeProgramUuid;
  return {
    id: "g1",
    name: "Crew",
    programUuid,
    aircraftIds: [],
    permissions: ["read"],
    ...overrides,
  };
}

function render(initial?: Group, review?: unknown) {
  return renderToStaticMarkup(
    h(GroupForm, {
      initial,
      review: review as GroupAccessReport | undefined,
      onDone: () => undefined,
    }),
  );
}

function submit(fields: [string, string][] = [["name", "Crew"]]) {
  const data = new FormData();
  for (const [name, value] of fields) data.append(name, value);
  return form.submit!(data);
}

// The "All aircraft" radio, then "Only selected aircraft".
const radios = (html: string) => html.match(/<input type="radio"[^>]*>/g)!;

describe("aircraft choice", () => {
  it("starts a new group with no aircraft choice and refuses to save it", async () => {
    expect(radios(render()).join("")).not.toContain("checked");
    await expect(submit()).rejects.toThrow(CHOOSE_GROUP_AIRCRAFT);
    expect(saveGroup).not.toHaveBeenCalled();
  });

  it("keeps an existing all-aircraft group's choice and saves it explicitly", async () => {
    const [all, selected] = radios(render(group()));
    expect(all).toContain('checked=""');
    expect(selected).not.toContain("checked");
    await submit([
      ["name", "Crew"],
      ["permissions", "flight"],
    ]);
    expect(saveGroup).toHaveBeenCalledWith(
      expect.objectContaining({
        aircraftIds: [],
        allAircraft: true,
        permissions: ["read", "flight"],
      }),
    );
  });

  it("asks again when the change log cannot confirm all-aircraft access", async () => {
    const html = render(group(), REVIEW);
    expect(radios(html).join("")).not.toContain("checked");
    expect(html).toContain("Confirm aircraft access.");
    await expect(submit()).rejects.toThrow(CHOOSE_GROUP_AIRCRAFT);
  });
});

describe("administrator and owner groups", () => {
  it("lets a Flight Program administrator group skip the choice", async () => {
    const html = render(group({ programAdmin: true }));
    expect(html).toContain("Flight Program administrators can access every");
    await submit();
    expect(saveGroup).toHaveBeenCalledWith(
      expect.objectContaining({ programAdmin: true, allAircraft: true }),
    );
  });

  it("saves an owner group as read-only with its named aircraft", async () => {
    const aircraftIds = [s.aircraft[0].uuid];
    render(group({ owner: true, aircraftIds }));
    await submit([
      ["name", "Owners"],
      ["permissions", "flight"],
    ]);
    expect(saveGroup).toHaveBeenCalledWith(
      expect.objectContaining({
        owner: true,
        permissions: ["read"],
        aircraftIds,
        allAircraft: undefined,
      }),
    );
  });
});

describe("the retired board role (ADR-0026)", () => {
  it("is not offered, and a saved group carries no board flag", async () => {
    const html = render(group());
    expect(html).toContain("Aircraft owner (read-only owner portal)");
    expect(html).toContain("Flight Program administrator");
    expect(html).not.toMatch(/board/i);
    await submit();
    expect(saveGroup.mock.calls[0][0]).not.toHaveProperty("board");
  });
});

describe("Flight Program", () => {
  it("offers other administrators only the active program", () => {
    const other = { ...s.programs![0], uuid: "other", name: "Other" };
    s.programs = [...s.programs!, other];
    s.user = { ...s.user, isAdmin: false };
    expect(render()).not.toContain(">Other</option>");
    s.user = { ...s.user, isAdmin: true };
    expect(render()).toContain(">Other</option>");
  });

  it("locks an existing group's program", () => {
    expect(render(group())).toMatch(/<select[^>]*disabled=""/);
    expect(render()).not.toMatch(/<select[^>]*disabled=""/);
  });

  it("keeps another program's group aircraft without the retired unscoped-group note", async () => {
    const other = { ...s.programs![0], uuid: "other", name: "Other" };
    s.programs = [...s.programs!, other];
    const aircraftIds = ["other-a", "other-b"];
    const html = render(group({ programUuid: "other", aircraftIds }));
    expect(html).toContain("Switch the active program to configure");
    expect(html).not.toContain("chosen earlier");
    await submit();
    expect(saveGroup).toHaveBeenCalledWith(
      expect.objectContaining({ programUuid: "other", aircraftIds }),
    );
  });
});

describe("Close", () => {
  it("sits beside Save and leaves without saving through onCancel", () => {
    const onDone = vi.fn();
    const onCancel = vi.fn();
    const html = renderToStaticMarkup(h(GroupForm, { onDone, onCancel }));
    expect(html).toMatch(/>\s*Save<\/button><button type="button"[^>]*>Close</);
    form.close!();
    expect(onCancel).toHaveBeenCalledOnce();
    expect(onDone).not.toHaveBeenCalled();
    expect(saveGroup).not.toHaveBeenCalled();
  });

  it("falls back to onDone when no onCancel is given", () => {
    const onDone = vi.fn();
    renderToStaticMarkup(h(GroupForm, { onDone }));
    form.close!();
    expect(onDone).toHaveBeenCalledOnce();
  });
});

describe("permissions", () => {
  const boxes = (html: string) =>
    html.match(/<input[^>]*name="permissions"[^>]*>/g)!;

  it("says what each permission lets a member do", () => {
    const html = render(group());
    expect(boxes(html)).toHaveLength(5);
    expect(html).toContain('aria-describedby="adm-means-flight"');
    expect(html).toContain(
      'id="adm-means-flight" class="adm-check-means">Log flights on the group&#x27;s aircraft.',
    );
    expect(html).toContain(
      'id="adm-means-tracking" class="adm-check-means">See aircraft positions and routes once tracking is on, and start paid lookups.',
    );
  });

  it("turns every write permission off for owner groups", () => {
    const all = boxes(render(group({ owner: true })));
    expect(all.every((b) => b.includes('disabled=""'))).toBe(true);
    expect(boxes(render(group())).some((b) => b.includes("disabled"))).toBe(
      false,
    );
  });
});

describe("before you save", () => {
  it("names the aircraft and the members a saved group changes", () => {
    const pilots = s.groups.find((g) => g.name === "Pilots")!;
    const html = render(pilots);
    expect(html).toContain("<h3>Before you save</h3>");
    expect(html).toMatch(/Members get these permissions on [^<]+ only\./);
    expect(html).toContain("Saving changes what Jordan Lee can do.");
  });

  it("says a new group has nobody yet and no aircraft chosen", () => {
    const html = render();
    expect(html).toContain("No aircraft chosen yet; choose above.");
    expect(html).toContain(
      "Nobody is in a new group: add people to it from Users afterwards.",
    );
  });

  it("says an administrator group reaches the whole program", () => {
    expect(render(group({ programAdmin: true }))).toContain(
      "Members manage the whole program.",
    );
  });
});
