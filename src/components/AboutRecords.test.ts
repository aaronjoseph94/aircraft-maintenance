/**
 * Responsibility: Pins the About these records page: its title and lead
 *   line, the Organization section each view reads from the install
 *   profile, without the contact person, and the Privacy and terms section.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/AboutRecords.tsx, react-dom/server, src/data
 *   (demo, demoHistory, demoSettings), src/domain (legalTexts, model,
 *   organization), tests/fixtures/retiredBoardGroups.ts.
 */
// @vitest-environment node
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { demoSnapshot, withDemoRole, type DemoRole } from "../data/demo";
import { demoWorkspaceView } from "../data/demoHistory";
import { appendDemoSetting } from "../data/demoSettings";
import { legalTextPayloadSchema } from "../domain/legalTexts";
import type { Snapshot } from "../domain/model";
import { organizationSchema } from "../domain/organization";
import {
  RETIRED_BOARD_MEMBER_ID,
  withRetiredBoardMember,
} from "../../tests/fixtures/retiredBoardGroups";
import { AboutRecords } from "./AboutRecords";

const workspace = vi.hoisted(() => ({ snapshot: null as unknown }));
vi.mock("@tanstack/react-router", () => ({
  Link: (props: { to: string; className?: string; children: string }) =>
    createElement(
      "a",
      { href: props.to, className: props.className },
      props.children,
    ),
}));
vi.mock("../data/store", () => ({
  useWorkspace: (select: (state: typeof workspace) => unknown) =>
    select(workspace),
}));

const SKYLINE = organizationSchema.parse({
  name: "Skyline Aviation",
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
const PUBLISHED_AT = Date.UTC(2026, 1, 4, 12);
const CONTACT = /Pat Doe|pat@skyline|316 555 0100|Contact:|Email:|Phone:/;
const USER_IDS = {
  admin: "demo-admin",
  pilot: "demo-pilot",
  owner: "demo-owner",
  retiredBoard: RETIRED_BOARD_MEMBER_ID,
};

// Each view as the demo serves it, through the same window and profile the
// browser receives, so a field the owner whitelist drops shows here.
function viewOf(
  role: DemoRole | "pilot" | "retiredBoard",
  saved = true,
  publish: (full: Snapshot) => void = () => {},
): Snapshot {
  const full = demoSnapshot();
  publish(full);
  if (saved)
    appendDemoSetting(full, "organization", {
      expectedVersion: 0,
      savedBy: USER_IDS.admin,
      schema: organizationSchema,
      payload: SKYLINE,
      action: "organization.updated",
    });
  if (role === "retiredBoard")
    return demoWorkspaceView(withRetiredBoardMember(full));
  if (role !== "pilot") return demoWorkspaceView(withDemoRole(full, role));
  // The demo has no pilot sign-in, so the pilot is signed in the way
  // withDemoRole signs in the administrator: the seed's member as the user.
  const pilot = full.members.find((m) => m.id === USER_IDS.pilot)!;
  return demoWorkspaceView({ ...full, user: pilot });
}

// Publishes the privacy notice once, on 4 Feb 2026; the terms stay unpublished.
function publishPrivacy(full: Snapshot) {
  appendDemoSetting(full, "privacyNotice", {
    expectedVersion: 0,
    savedBy: USER_IDS.admin,
    schema: legalTextPayloadSchema,
    payload: { text: "We keep your name." },
    action: "privacyNotice.published",
    reason: "First version",
  });
  full.settingVersions!.privacyNotice![0].savedAt = PUBLISHED_AT;
}

function render(s: Snapshot | null) {
  workspace.snapshot = s;
  return renderToStaticMarkup(createElement(AboutRecords));
}

describe("AboutRecords", () => {
  it("titles the page About these records under one lead line", () => {
    const html = render(viewOf("admin"));
    expect(html).toContain("<h1>About these records</h1>");
    expect(html).toContain(
      "How this install keeps its maintenance records, for everyone who reads them.",
    );
  });

  it("sets each section on its own card", () => {
    const html = render(viewOf("admin"));
    for (const id of [
      "about-organization",
      "about-records-time-zone",
      "about-privacy-and-terms",
    ])
      expect(html).toContain(`<section class="panel" aria-labelledby="${id}">`);
  });

  it("shows every view the organization's line and postal address, never its contact", () => {
    for (const role of ["admin", "pilot", "owner", "retiredBoard"] as const) {
      const s = viewOf(role);
      expect(s.user.id).toBe(USER_IDS[role]);
      const html = render(s);
      expect(html).toMatch(/<h2[^>]*>Organization<\/h2>/);
      expect(html).toContain("Skyline Aviation, certificate number SKY123");
      expect(html).toContain("1 Hangar Way<br/>Wichita, KS, 67209<br/>US");
      expect(html).not.toMatch(CONTACT);
    }
  });

  it("leaves the section out before the organization is saved", () => {
    expect(render(viewOf("owner", false))).not.toContain("Organization");
    expect(render(null)).not.toContain("Organization");
  });

  it("lists each legal text's version and date for every view, or says it is not published", () => {
    for (const role of ["admin", "pilot", "owner", "retiredBoard"] as const) {
      const html = render(viewOf(role, true, publishPrivacy));
      expect(html).toMatch(/<h2[^>]*>Privacy and terms<\/h2>/);
      expect(html).toMatch(
        /<a href="\/privacy" class="legal-link">Privacy notice<\/a> · Version 1 · published [^<]*2026/,
      );
      expect(html).toContain(
        '<a href="/terms" class="legal-link">Terms of use</a> · Not published yet',
      );
      expect(html).not.toContain("We keep your name.");
    }
  });

  it("links both texts without a status when the device's copy cannot tell", () => {
    const s = viewOf("pilot", false);
    const html = render({ ...s, installProfile: undefined });
    expect(html).toContain(
      '<a href="/privacy" class="legal-link">Privacy notice</a>',
    );
    expect(html).toContain(
      '<a href="/terms" class="legal-link">Terms of use</a>',
    );
    expect(html).not.toContain("Not published yet");
  });
});
