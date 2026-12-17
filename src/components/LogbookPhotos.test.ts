/**
 * Responsibility: Pins who sees the logbook photo control, the thumbnail
 *   order, the waiting and failed marks on queued photos, and the prompt
 *   after a flight saves. The camera input and the full-size dialog need a
 *   browser: tests/e2e/logbook-photos.spec.ts covers them.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/LogbookPhotos.tsx, src/data/demo.ts,
 *   src/data/logbookPhotos.ts (types), src/domain/aircraftFiles.ts (types),
 *   react-dom/server.
 */
// @vitest-environment node
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { demoSnapshot } from "../data/demo";
import type { PendingLogbookPhoto } from "../data/logbookPhotos";
import type { AircraftFile } from "../domain/aircraftFiles";
import type { Snapshot } from "../domain/model";
import {
  LogbookPhotoPrompt,
  LogbookPhotoStrip,
  type LogbookPhotoTarget,
} from "./LogbookPhotos";

let workspace = {
  snapshot: null as Snapshot | null,
  pendingPhotos: [] as PendingLogbookPhoto[],
  attachLogbookPhoto: vi.fn(),
};
vi.mock("../data/store", () => ({ useWorkspace: () => workspace }));

const TARGET: LogbookPhotoTarget = {
  aircraftUuid: "demo-206",
  linkedKind: "flight",
  linkedUuid: "flight-1",
};

const photo = (n: number, extra: Partial<AircraftFile> = {}): AircraftFile => ({
  uuid: `p${n}`,
  aircraftUuid: "demo-206",
  category: "logbook-page",
  linkedKind: "flight",
  linkedUuid: "flight-1",
  name: `page-${n}.jpg`,
  type: "image/jpeg",
  size: 2048,
  uploadedAt: n,
  url: `https://files.example/${n}`,
  ...extra,
});

const queued = (name: string, error?: string): PendingLogbookPhoto => ({
  key: `flight-1:${name}`,
  aircraftUuid: "demo-206",
  linkedKind: "flight",
  linkedUuid: "flight-1",
  authorId: "demo-admin",
  programUuid: "demo-program",
  name,
  type: "image/jpeg",
  size: 3,
  queuedAt: 1,
  error,
  blob: new Blob([new Uint8Array([1])]),
});

function render(
  files: AircraftFile[],
  options: {
    user?: string;
    pending?: PendingLogbookPhoto[];
    compact?: boolean;
  } = {},
) {
  const snapshot = demoSnapshot();
  snapshot.aircraftFiles = files;
  if (options.user)
    snapshot.user = snapshot.members.find((m) => m.id === options.user)!;
  workspace = {
    snapshot,
    pendingPhotos: options.pending ?? [],
    attachLogbookPhoto: vi.fn(),
  };
  return renderToStaticMarkup(
    h(LogbookPhotoStrip, {
      target: TARGET,
      label: "Add a photo",
      compact: options.compact,
    }),
  );
}

describe("LogbookPhotoStrip", () => {
  it("offers the rear camera to a pilot with flight permission and nothing to a reader", () => {
    const html = render([], { user: "demo-pilot" });
    expect(html).toContain('capture="environment"');
    expect(html).toContain('accept="image/*"');
    expect(html).toContain("Add a photo");
    // An observer reads the aircraft but may not write to it.
    const snapshot = demoSnapshot();
    snapshot.user = { ...snapshot.user, isAdmin: false, groupIds: [] };
    workspace = { snapshot, pendingPhotos: [], attachLogbookPhoto: vi.fn() };
    expect(
      renderToStaticMarkup(
        h(LogbookPhotoStrip, { target: TARGET, label: "Add a photo" }),
      ),
    ).toBe("");
  });

  it("shows a record's current photos oldest first and none of another record's", () => {
    const html = render([
      photo(3),
      photo(1),
      photo(2, { archivedAt: 9 }),
      photo(4, { linkedUuid: "flight-2" }),
    ]);
    const labels = [
      ...html.matchAll(/aria-label="Open logbook photo ([^"]+)"/g),
    ].map((m) => m[1]);
    expect(labels).toEqual(["page-1.jpg", "page-3.jpg"]);
  });

  it("marks queued photos as waiting, or failed after a refusal", () => {
    const html = render([], {
      pending: [queued("a.jpg"), queued("b.jpg", "Flight not found.")],
    });
    expect(html).toContain('title="Waiting to upload"');
    expect(html).toContain(">Waiting<");
    expect(html).toContain('title="Flight not found."');
    expect(html).toContain(">Failed<");
  });
});

describe("LogbookPhotoStrip compact", () => {
  const files = [photo(1), photo(2)];
  const pending = [queued("a.jpg")];
  const names = (html: string) =>
    [...html.matchAll(/aria-label="([^"]+)"/g)].map((m) => m[1]);
  // Text a screen reader would read: the tags and the hidden-label class
  // do not change it.
  const text = (html: string) => html.replace(/<[^>]*>/g, "");

  it("keeps every button, name and the control's label as the full strip has them", () => {
    const full = render(files, { user: "demo-pilot", pending });
    const compact = render(files, {
      user: "demo-pilot",
      pending,
      compact: true,
    });
    expect(names(compact)).toEqual(names(full));
    expect(text(compact)).toBe(text(full));
    expect(compact.match(/<input /g)).toHaveLength(
      full.match(/<input /g)!.length,
    );
    expect(compact.match(/<button /g)).toHaveLength(
      full.match(/<button /g)!.length,
    );
  });

  it("shows the camera alone, naming the control for screen readers and as a tooltip", () => {
    const full = render([], { user: "demo-pilot" });
    const compact = render([], { user: "demo-pilot", compact: true });
    expect(full).not.toContain("lp-icon-button");
    expect(full).not.toContain("sr-only");
    expect(compact).toContain("button small lp-button lp-icon-button");
    expect(compact).toContain('title="Add a photo"');
    expect(compact).toContain('<span class="sr-only">Add a photo</span>');
  });

  it("still hides the strip from a reader who may not add a photo", () => {
    const snapshot = demoSnapshot();
    snapshot.user = { ...snapshot.user, isAdmin: false, groupIds: [] };
    workspace = { snapshot, pendingPhotos: [], attachLogbookPhoto: vi.fn() };
    const html = renderToStaticMarkup(
      h(LogbookPhotoStrip, {
        target: TARGET,
        label: "Add a photo",
        compact: true,
      }),
    );
    expect(html).toBe("");
  });
});

describe("LogbookPhotoPrompt", () => {
  it("shows its sentence at once but hidden, and mounts its live region empty", () => {
    workspace = {
      snapshot: demoSnapshot(),
      pendingPhotos: [],
      attachLogbookPhoto: vi.fn(),
    };
    const html = renderToStaticMarkup(
      h(LogbookPhotoPrompt, { target: TARGET, onDismiss: () => undefined }),
    );
    expect(html).toMatch(/^<div class="[^"]*lp-prompt[^"]*">/);
    expect(html).toContain(
      '<span class="lp-prompt-text" aria-hidden="true"><strong>Flight saved.</strong> Photo the paper logbook line now or later.</span>',
    );
    expect(html.match(/role="status"/g)).toHaveLength(1);
    expect(html).toContain('<span role="status" class="sr-only"></span>');
    expect(html).toContain("Add a photo of the logbook line");
    expect(html).toContain(">Done<");
  });

  it("puts the photo control and Done in one row under the sentence", () => {
    workspace = {
      snapshot: demoSnapshot(),
      pendingPhotos: [],
      attachLogbookPhoto: vi.fn(),
    };
    const html = renderToStaticMarkup(
      h(LogbookPhotoPrompt, { target: TARGET, onDismiss: () => undefined }),
    );
    expect(html).toMatch(
      /<\/span><div class="lp-prompt-actions">.*Add a photo of the logbook line.*>Done<\/button><\/div>/s,
    );
  });
});
