/**
 * Responsibility: Pins Settings → Organization's Records time zone block for
 *   each state of the zone (confirmed, adopted, the deployment's, the default
 *   and a damaged row), its picker, offline read-only, and the /about list.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/RecordsTimeZoneSettings.tsx,
 *   react-dom/server, src/data/demo.ts (seed), src/domain (model,
 *   recordsSettings, recordsTimeZone), tests/fixtures/recordsSettings.ts.
 */
// @vitest-environment node
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { withRecords } from "../../tests/fixtures/recordsSettings";
import { demoSnapshot } from "../data/demo";
import type { Snapshot } from "../domain/model";
import type {
  RecordsTimeZoneView,
  SettingChange,
} from "../domain/recordsSettings";
import { zoneLabel } from "../domain/recordsTimeZone";
import {
  RecordsTimeZoneBlock,
  RecordsTimeZoneSection,
} from "./RecordsTimeZoneSettings";

const workspace = vi.hoisted(() => ({
  snapshot: null as unknown,
  online: true,
  connected: true,
  backend: null,
}));
vi.mock("../data/store", () => ({
  useWorkspace: Object.assign(
    (select?: (state: typeof workspace) => unknown) =>
      select ? select(workspace) : workspace,
    { getState: () => workspace },
  ),
}));

const CHICAGO = "America/Chicago";
const NEW_YORK = "America/New_York";
const SET_AT = Date.parse("2026-12-01T12:00:00Z");
const CHANGED: SettingChange = {
  kind: "changed",
  from: NEW_YORK,
  to: CHICAGO,
  at: SET_AT,
  by: "Jordan Lee",
  reason: "Base moved to Texas",
};
const ADOPTED: SettingChange = {
  kind: "adopted",
  to: NEW_YORK,
  at: SET_AT - 1000,
  by: "the system",
  reason: "Adopted the default; RECORDS_TIME_ZONE was not set.",
};

function viewOf(fields: Partial<RecordsTimeZoneView>): RecordsTimeZoneView {
  return {
    zone: CHICAGO,
    source: "stored",
    confirmed: true,
    damaged: false,
    changes: [CHANGED, ADOPTED],
    moreChanges: false,
    ...fields,
  };
}

function snapshotWith(view: RecordsTimeZoneView | undefined): Snapshot {
  const s = demoSnapshot();
  return view
    ? withRecords(s, { timeZone: view })
    : { ...s, installProfile: {} };
}

function render(view: RecordsTimeZoneView | undefined) {
  workspace.snapshot = snapshotWith(view);
  return unescape(renderToStaticMarkup(createElement(RecordsTimeZoneBlock)));
}

function renderAbout(view: RecordsTimeZoneView | undefined) {
  workspace.snapshot = snapshotWith(view);
  return unescape(renderToStaticMarkup(createElement(RecordsTimeZoneSection)));
}

// React escapes apostrophes; the copy is compared as people read it.
function unescape(html: string) {
  return html.replaceAll("&#x27;", "'");
}

afterEach(() => {
  vi.restoreAllMocks();
  workspace.online = true;
  workspace.connected = true;
});

describe("the Records time zone block", () => {
  it("shows the zone in force, who set it and when, and offers a change", () => {
    const html = render(viewOf({}));
    expect(html).toContain('id="records-time-zone"');
    expect(html).toContain(
      `${zoneLabel(CHICAGO)} · set 1 Dec 2026 by Jordan Lee`,
    );
    expect(html).toContain("Change time zone");
    expect(html).not.toContain("Keep this time zone");
    expect(html).toContain("Shown to everyone and on exports.");
    expect(html).toMatch(/<option value="America\/Chicago" selected="">/);
  });

  it("offers Keep this time zone while the stored zone is unconfirmed", () => {
    const html = render(
      viewOf({ zone: NEW_YORK, confirmed: false, changes: [ADOPTED] }),
    );
    expect(html).toContain(
      "Unconfirmed: adopted from the deployment. Confirm or change it.",
    );
    expect(html).toContain("Keep this time zone");
    expect(html).not.toContain("Change time zone");
  });

  it("asks an administrator to choose when the deployment's zone cannot be saved", () => {
    const html = render(
      viewOf({
        zone: "+05:30",
        source: "deployment",
        confirmed: false,
        changes: [],
      }),
    );
    expect(html).toContain(
      "Unconfirmed: the deployment's RECORDS_TIME_ZONE setting, +05:30, is not a time zone name the app can save. Choose a time zone.",
    );
    expect(html).toMatch(
      /<option value=""[^>]*selected=""[^>]*>Choose a time zone/,
    );
    expect(html).not.toContain("Keep this time zone");
  });

  it("preselects UTC for a deployment set to one of its aliases", () => {
    const html = render(
      viewOf({
        zone: "Etc/UTC",
        source: "deployment",
        confirmed: false,
        changes: [],
      }),
    );
    expect(html).toContain(
      "Unconfirmed: the server uses the deployment's RECORDS_TIME_ZONE setting. Confirm or change it.",
    );
    expect(html).toMatch(/<option value="UTC" selected="">/);
    expect(html).toContain("Keep this time zone");
  });

  it("preselects the zone an alias names, as adoption would store it", () => {
    const html = render(
      viewOf({
        zone: "US/Central",
        source: "deployment",
        confirmed: false,
        changes: [],
      }),
    );
    expect(html).toContain(
      "Unconfirmed: the server uses the deployment's RECORDS_TIME_ZONE setting. Confirm or change it.",
    );
    expect(html).toMatch(/<option value="America\/Chicago" selected="">/);
    expect(html).toContain("Keep this time zone");
  });

  it("never offers to keep a zone this browser does not list", () => {
    vi.spyOn(Intl, "supportedValuesOf").mockReturnValue([CHICAGO]);
    const html = render(
      viewOf({ zone: "Europe/Paris", confirmed: false, changes: [ADOPTED] }),
    );
    expect(html).toMatch(
      /<option value=""[^>]*selected=""[^>]*>Choose a time zone/,
    );
    expect(html).not.toContain("Keep this time zone");
  });

  it("says when the zone is the default", () => {
    const html = render(
      viewOf({
        zone: NEW_YORK,
        source: "default",
        confirmed: false,
        changes: [],
      }),
    );
    expect(html).toContain(
      "Unconfirmed: the default, used until a time zone is saved. Confirm or change it.",
    );
  });

  it("says a damaged saved zone cannot be read and how to repair it", () => {
    const html = render(
      viewOf({
        zone: NEW_YORK,
        source: "default",
        confirmed: false,
        damaged: true,
        changes: [],
      }),
    );
    expect(html).toContain(
      `The saved records time zone cannot be read; using ${zoneLabel(NEW_YORK)}. Save a time zone to repair it.`,
    );
  });

  it("lists ICU's older ids under their current names, once each", () => {
    vi.spyOn(Intl, "supportedValuesOf").mockReturnValue([
      "Asia/Calcutta",
      "Asia/Kolkata",
      "Europe/Kiev",
      "Etc/UTC",
      CHICAGO,
      "Europe/Paris",
    ]);
    const html = render(viewOf({ zone: "Asia/Kolkata" }));
    expect(html).toMatch(/<option value="Asia\/Kolkata" selected="">/);
    expect(html).toContain('<option value="Europe/Kyiv">');
    expect(html).not.toContain("Asia/Calcutta");
    expect(html).not.toContain("Europe/Kiev");
    expect(html.match(/<option value="UTC"/g)).toHaveLength(1);
    expect(html.match(/<option value="America\/Chicago"/g)).toHaveLength(1);
    const recommended = html.indexOf('label="Recommended"');
    const all = html.indexOf('label="All time zones"');
    expect(recommended).toBeGreaterThan(-1);
    expect(all).toBeGreaterThan(recommended);
    expect(html.indexOf('value="Asia/Kolkata"')).toBeGreaterThan(all);
    expect(html.indexOf('value="Asia/Kolkata"')).toBeLessThan(
      html.indexOf('value="Europe/Kyiv"'),
    );
  });

  it("is read-only offline and says Reconnect to change.", () => {
    workspace.online = false;
    const html = render(viewOf({}));
    expect(html).toContain("Reconnect to change.");
    expect(html).toMatch(/<fieldset disabled="">/);
  });

  it("says the zone is not yet known on a device without a profile", () => {
    const html = render(undefined);
    expect(html).toContain(
      "The records time zone is not yet known on this device.",
    );
    expect(html).not.toContain("<form");
  });
});

describe("the About these records zone section", () => {
  it("lists the zone, its source and its changes newest first, in words", () => {
    const html = renderAbout(viewOf({}));
    expect(html).toMatch(/<h2[^>]*>Records time zone<\/h2>/);
    expect(html).toContain(zoneLabel(CHICAGO));
    expect(html).toContain("Saved in the app's settings.");
    const changed = html.indexOf(
      "2026-12-01 12:00 UTC</time> from America/New_York to America/Chicago by Jordan Lee: Base moved to Texas",
    );
    const adopted = html.indexOf("adopted America/New_York by the system");
    expect(changed).toBeGreaterThan(-1);
    expect(adopted).toBeGreaterThan(changed);
    expect(html).not.toContain("→");
    expect(html).not.toContain("Earlier changes are in the change log.");
  });

  it("marks an unconfirmed zone and points to the change log for older changes", () => {
    const html = renderAbout(viewOf({ confirmed: false, moreChanges: true }));
    expect(html).toContain(`${zoneLabel(CHICAGO)} (unconfirmed)`);
    expect(html).toContain("Earlier changes are in the change log.");
  });

  it("says the zone is not yet known without a profile", () => {
    expect(renderAbout(undefined)).toContain(
      "Records time zone: not yet known on this device",
    );
  });
});
