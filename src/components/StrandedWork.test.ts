/**
 * Responsibility: Pins how work an earlier backend left on the device is
 *   told, listed in the Sync center and exported: counts, each person's
 *   share, the administrator's export and dismissing the notice.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/StrandedWork.tsx, react-dom/server,
 *   src/data/demo.ts (seed), src/data/strandedWork.ts (types).
 *
 * Server rendering runs no handlers, so the JSX runtime mock keeps each
 * button's click handler by its text or label.
 */
// @vitest-environment node
import { createElement as h, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { demoSnapshot } from "../data/demo";
import type { StrandedWork } from "../data/strandedWork";

const ui = vi.hoisted(() => ({
  workspace: {} as Record<string, unknown>,
  clicks: new Map<string, () => unknown>(),
  downloads: [] as { name: string; text: string }[],
  read: vi.fn(),
}));
vi.mock("react/jsx-dev-runtime", async (original) => {
  const runtime = await original<typeof import("react/jsx-dev-runtime")>();
  const textOf = (node: unknown): string => {
    if (typeof node === "string" || typeof node === "number")
      return String(node);
    return Array.isArray(node) ? node.map(textOf).join("") : "";
  };
  const jsxDEV: typeof runtime.jsxDEV = (type, props, ...rest) => {
    const { onClick, children, ...attributes } = props as {
      onClick?: () => unknown;
      children?: unknown;
      "aria-label"?: string;
    };
    const name = attributes["aria-label"] ?? textOf(children).trim();
    if (typeof type === "string" && onClick) ui.clicks.set(name, onClick);
    return runtime.jsxDEV(type, props, ...rest);
  };
  return { ...runtime, jsxDEV };
});
vi.mock("../data/store", () => ({ useWorkspace: () => ui.workspace }));
vi.mock("@tanstack/react-router", () => ({
  Link: (props: { to: string; className?: string; children: ReactNode }) =>
    h("a", { href: props.to, className: props.className }, props.children),
}));
vi.mock("./ui", async (original) => ({
  ...(await original<typeof import("./ui")>()),
  download: (name: string, text: string) => ui.downloads.push({ name, text }),
}));
vi.mock("../data/strandedWork", async (original) => ({
  ...(await original<typeof import("../data/strandedWork")>()),
  readStrandedWork: ui.read,
}));

const OLD = "live:https://old.convex.cloud";
const PILOT = "demo-pilot";
const ADMIN = "demo-admin";

const entry = (uuid: string, authorId: string) => ({
  namespace: OLD,
  operation: {
    kind: "discrepancy" as const,
    uuid,
    authorId,
    aircraftUuid: "demo-206",
    description: "Left landing light out",
  },
  queuedAt: Date.parse("2026-11-29T09:00:00Z"),
});
const photo = (key: string, authorId: string) => ({
  namespace: OLD,
  key,
  aircraftUuid: "demo-208",
  linkedKind: "flight" as const,
  linkedUuid: "f1",
  authorId,
  name: "logbook.jpg",
  type: "image/jpeg",
  size: 1,
  queuedAt: Date.parse("2026-11-29T10:00:00Z"),
  blob: new Blob([new Uint8Array([1])]),
});
const preflight = {
  uuid: "6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b",
  savedAt: "2026-11-30T14:00:00.000Z",
  verifiedAt: "2026-11-30T14:00:00.000Z",
  opening: { version: 1, hobbs: 100, tach: 90 },
  input: {
    aircraftUuid: "demo-182",
    pilotId: PILOT,
    startTime: "2026-11-30T14:05:00.000Z",
    origin: "KFDK",
    destination: "",
    landings: 0,
    cycles: 0,
    flightRules: "VFR",
    operation: "Private (Part 91)",
    remarks: "",
    discrepancy: "",
  },
};
const work: StrandedWork = {
  entries: [entry("pilot-entry", PILOT), entry("admin-entry", ADMIN)],
  photos: [photo("f1:admin", ADMIN)],
  flightSessions: [
    {
      namespace: OLD,
      userId: PILOT,
      programId: "p1",
      text: JSON.stringify([preflight]),
    },
    { namespace: OLD, userId: ADMIN, programId: "p1", text: "{" },
  ],
};
const report = {
  stranded: new Map([
    [OLD, 3],
    ["?", 1],
  ]),
  strandedFlights: new Map([[OLD, 2]]),
};

let stranded: typeof import("./StrandedWork");

function signIn(id: string, isAdmin: boolean) {
  const snapshot = demoSnapshot();
  ui.workspace = {
    snapshot: { ...snapshot, user: { ...snapshot.user, id, isAdmin } },
  };
}

function render(component: () => ReactNode) {
  ui.clicks.clear();
  return renderToStaticMarkup(h(component)).replace(/<!-- -->/g, "");
}

function click(name: string) {
  const handler = ui.clicks.get(name);
  if (handler === undefined) throw new Error(`No control named ${name}`);
  return handler();
}

beforeEach(async () => {
  vi.resetModules();
  ui.downloads = [];
  ui.read.mockReset().mockResolvedValue(work);
  signIn(PILOT, false);
  stranded = await import("./StrandedWork");
});

describe("the notice", () => {
  it("shows nothing until a start reports work from an earlier server", async () => {
    expect(render(stranded.StrandedNotice)).toBe("");
    await stranded.offerStrandedEntries({
      stranded: new Map(),
      strandedFlights: new Map(),
    });
    expect(render(stranded.StrandedNotice)).toBe("");
    expect(ui.read).not.toHaveBeenCalled();
  });

  it("counts the entries, photos and open flights, and links to the Sync center", async () => {
    await stranded.offerStrandedEntries(report);
    const html = render(stranded.StrandedNotice);

    expect(ui.read).toHaveBeenCalledWith([OLD, "?"]);
    expect(html).toContain('role="status"');
    expect(html).toContain(
      "4 entries or photos from an earlier server are still on this device and can&#x27;t sync here.",
    );
    expect(html).toContain(
      "2 open flights from an earlier server are still on this device.",
    );
    expect(html).toContain('<a href="/sync"');
    expect(html).toContain("See them in the Sync center");
  });

  it("words one entry and one open flight in the singular, leaving out a zero", async () => {
    await stranded.offerStrandedEntries({
      stranded: new Map([[OLD, 1]]),
      strandedFlights: new Map(),
    });
    const html = render(stranded.StrandedNotice);
    expect(html).toContain(
      "1 entry or photo from an earlier server is still on this device and can&#x27;t sync here.",
    );
    expect(html).not.toContain("open flight");

    await stranded.offerStrandedEntries({
      stranded: new Map(),
      strandedFlights: new Map([[OLD, 1]]),
    });
    expect(render(stranded.StrandedNotice)).toContain(
      "1 open flight from an earlier server is still on this device.",
    );
    expect(render(stranded.StrandedNotice)).not.toContain("entry or photo");
  });

  it("offers a person the export of their own share only, once it is read", async () => {
    const offered = stranded.offerStrandedEntries(report);
    expect(render(stranded.StrandedNotice)).not.toContain("Export");
    await offered;

    const html = render(stranded.StrandedNotice);
    expect(html).toContain("Export my entries from the earlier server");
    expect(html).not.toContain("Export all entries from the earlier server");
    await click("Export my entries from the earlier server");
    expect(ui.downloads.map((d) => d.name)).toEqual([
      "earlier-server-entries.json",
    ]);
    const saved = JSON.parse(ui.downloads[0].text);
    expect(
      saved.entries.map((q: (typeof work.entries)[0]) => q.operation.uuid),
    ).toEqual(["pilot-entry"]);
    expect(saved.photos).toEqual([]);
    expect(
      saved.flightSessions.map((f: { userId: string }) => f.userId),
    ).toEqual([PILOT]);
  });

  it("offers a system administrator the export of everyone's share", async () => {
    signIn(ADMIN, true);
    await stranded.offerStrandedEntries(report);

    render(stranded.StrandedNotice);
    await click("Export all entries from the earlier server");

    expect(ui.downloads.map((d) => d.name)).toEqual([
      "all-earlier-server-entries.json",
    ]);
    const saved = JSON.parse(ui.downloads[0].text);
    expect(saved.entries).toHaveLength(2);
    expect(saved.photos).toHaveLength(1);
    expect(saved.flightSessions).toHaveLength(2);
  });

  it("leaves out the own export when nothing there is the person's", async () => {
    signIn("demo-mechanic", false);
    await stranded.offerStrandedEntries(report);
    const html = render(stranded.StrandedNotice);
    expect(html).not.toContain("Export");
    expect(html).toContain("See them in the Sync center");
  });

  it("never lets the late read of an earlier report replace a newer one", async () => {
    signIn(ADMIN, true);
    let finishFirst = (_work: StrandedWork) => {};
    ui.read.mockImplementationOnce(
      () => new Promise<StrandedWork>((resolve) => (finishFirst = resolve)),
    );
    const first = stranded.offerStrandedEntries(report);
    await stranded.offerStrandedEntries({ ...report });
    finishFirst({ entries: [], photos: [], flightSessions: [] });
    await first;

    expect(
      render(stranded.StrandedWorkSection).match(/ds-list-row/g),
    ).toHaveLength(5);
  });

  it("hides once dismissed, until the next start reports again", async () => {
    await stranded.offerStrandedEntries(report);
    render(stranded.StrandedNotice);
    click("Dismiss the notice about entries from an earlier server");
    expect(render(stranded.StrandedNotice)).toBe("");

    await stranded.offerStrandedEntries(report);
    expect(render(stranded.StrandedNotice)).toContain("earlier server");
  });
});

describe("the Sync center section", () => {
  it("shows nothing without a report", () => {
    expect(render(stranded.StrandedWorkSection)).toBe("");
  });

  it("lists the person's own entries and open flights, by aircraft and pilot", async () => {
    await stranded.offerStrandedEntries(report);
    const html = render(stranded.StrandedWorkSection);

    expect(html).toContain("From an earlier server");
    expect(html).toContain("Discrepancy · N206DF");
    expect(html).toContain("Left landing light out");
    expect(html).toContain("Open flight · N182DF");
    expect(html).toContain("Jordan Lee · started");
    expect(html.match(/ds-list-row/g)).toHaveLength(2);
    expect(html).not.toContain("Logbook photo");
    expect(html).toContain("Export my entries from the earlier server");
  });

  it("lists everyone's share to a system administrator, an unreadable flight included", async () => {
    signIn(ADMIN, true);
    await stranded.offerStrandedEntries(report);
    const html = render(stranded.StrandedWorkSection);

    expect(html.match(/ds-list-row/g)).toHaveLength(5);
    expect(html).toContain("Logbook photo · N208DF");
    expect(html).toContain("logbook.jpg");
    expect(html).toContain("Open flight · saved details can&#x27;t be read");
    expect(html).toContain("Export all entries from the earlier server");
  });

  it("says when none of it is the person's, and who can export it", async () => {
    signIn("demo-mechanic", false);
    await stranded.offerStrandedEntries(report);
    expect(render(stranded.StrandedWorkSection)).toContain(
      "None of them are yours. A system administrator can export them.",
    );
  });

  it("says when the device could not read them", async () => {
    ui.read.mockRejectedValue(new DOMException("Blocked", "UnknownError"));
    await stranded.offerStrandedEntries(report);
    expect(render(stranded.StrandedWorkSection)).toContain(
      "This device couldn&#x27;t read them. Reload the app to try again.",
    );
  });
});
