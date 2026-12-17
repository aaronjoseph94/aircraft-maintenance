/**
 * Responsibility: Pins what the shared Administration lists promise: ten
 *   rows to a page with a pager after that, the plain-language group card
 *   with its Delete group control, and the aircraft access table's counts
 *   and missing-group warning.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components (AdminGroupCards, AdminAircraftAccess,
 *   AdminOverview), react-dom/server, src/data/demo.ts (seed),
 *   tests/fixtures/retiredBoardGroups.ts.
 */
// @vitest-environment node
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { demoSnapshot } from "../data/demo";
import {
  RETIRED_BOARD_KINDS,
  retiredBoardGroup,
} from "../../tests/fixtures/retiredBoardGroups";
import type { Group } from "../domain/model";
import { AircraftAccessTable } from "./AdminAircraftAccess";
import { GroupCards } from "./AdminGroupCards";
import { AdminOverview } from "./AdminOverview";

// A marker per Delete group control, naming the group it deletes.
vi.mock("./DeleteGroupButton", () => ({
  DeleteGroupButton: ({ group }: { group: Group }) => `[delete ${group.id}]`,
}));

const s = demoSnapshot();
const [pilots] = s.groups;

function group(id: string, fields: Partial<Group> = {}): Group {
  return {
    id,
    name: id,
    programUuid: s.activeProgramUuid,
    aircraftIds: [],
    permissions: ["read"],
    ...fields,
  };
}

function cards(groups: Group[]) {
  return renderToStaticMarkup(
    h(GroupCards, {
      groups,
      members: s.members,
      aircraft: s.aircraft,
      enabled: true,
      onEdit: () => undefined,
    }),
  );
}

describe("GroupCards", () => {
  it("says what each kind of group means", () => {
    const html = cards([
      group("all"),
      group("owners", { owner: true }),
      { ...pilots, programAdmin: true },
    ]);
    expect(html).toContain("Members get the read-only owner portal");
    expect(html).toContain("<dd>read</dd>");
    expect(html).toContain(
      "<dd>All program aircraft, including any added later</dd>",
    );
    expect(html).not.toContain("<dt>Menu</dt>");
    expect(html).toContain("<dd>Everything in this Flight Program</dd>");
  });

  describe("for a retired board group (ADR-0026)", () => {
    const retired = (kind: (typeof RETIRED_BOARD_KINDS)[number]) =>
      retiredBoardGroup(kind, s.activeProgramUuid ?? "", s.aircraft[0].uuid);

    it.each(RETIRED_BOARD_KINDS)(
      "says that %s gives its members nothing and offers Delete group only",
      (kind) => {
        const html = cards([retired(kind)]);
        expect(html).toMatch(
          /ds-tone-warn"><span class="ds-pill-dot" aria-hidden="true"><\/span>Retired board group: no access</,
        );
        expect(html).toContain(
          "Members get nothing from this group. Delete it.",
        );
        expect(html).toContain("<dt>Can</dt><dd>Nothing</dd>");
        expect(html).not.toContain("<dt>Aircraft</dt>");
        expect(html).not.toContain("<button");
        expect(html).not.toContain("disabled");
        expect(html.match(/\[delete [^\]]+\]/g)).toEqual([
          `[delete ${retired(kind).id}]`,
        ]);
      },
    );

    it.each(RETIRED_BOARD_KINDS)(
      "never calls %s an owner, an administrator or a read-only view, whatever it stores",
      (kind) => {
        const html = cards([retired(kind)]);
        for (const claim of [
          "Aircraft owner",
          "Flight Program administrator",
          "Everything in this Flight Program",
          "read-only owner portal",
          "board view",
          "Board member",
        ])
          expect(html).not.toContain(claim);
      },
    );

    it("leaves Edit group on the ordinary cards beside it", () => {
      const html = cards([retired("B1"), group("all")]);
      expect(html.match(/>Edit group</g)).toHaveLength(1);
      expect(html.split("<article")[2]).toContain(">Edit group</button>");
    });
  });

  it("puts one Delete group on every card, for that card's group", () => {
    const html = cards([group("a"), group("b", { owner: true }), pilots]);
    expect(html.match(/\[delete [^\]]+\]/g)).toEqual([
      "[delete a]",
      "[delete b]",
      `[delete ${pilots.id}]`,
    ]);
    const cardsHtml = html.split("<article").slice(1);
    for (const card of cardsHtml) expect(card).toMatch(/\[delete [^\]]+\]/);
  });

  it("pages after ten groups", () => {
    const eleven = Array.from({ length: 11 }, (_, i) => group(`g${i}`));
    const html = cards(eleven);
    expect(html.match(/<article/g)).toHaveLength(10);
    expect(html.match(/\[delete /g)).toHaveLength(10);
    expect(html).toContain("Showing 1–10 of 11");
    expect(cards(eleven.slice(1))).not.toContain("Showing");
  });
});

describe("AircraftAccessTable", () => {
  const table = (groups: Group[]) =>
    renderToStaticMarkup(
      h(AircraftAccessTable, {
        aircraft: s.aircraft,
        groups,
        members: s.members,
        actions: (a) => `[edit ${a.registration}]`,
      }),
    );

  it("counts people per aircraft and names the groups reaching it", () => {
    const html = table([{ ...pilots, aircraftIds: [s.aircraft[0].uuid] }]);
    expect(html.match(/data-label="Can add flights">1 person</g)).toHaveLength(
      1,
    );
    expect(html.match(/<li>Pilots<\/li>/g)).toHaveLength(1);
    expect(html.match(/No group covers it/g)).toHaveLength(2);
    expect(html).toContain(`[edit ${s.aircraft[0].registration}]`);
    expect(html).toContain('aria-sort="none"');
  });
});

describe("AdminOverview", () => {
  it("renders nothing while no gap is open", () => {
    const pilots = s.groups.filter((g) => g.id === "demo-pilots");
    const props = { members: s.members, groups: pilots, allGroups: s.groups };
    expect(renderToStaticMarkup(h(AdminOverview, props))).toBe("");
  });

  it("offers a way to the gap only where the caller gives one", () => {
    const props = { members: s.members, groups: [group("unused")] };
    const plain = renderToStaticMarkup(h(AdminOverview, props));
    expect(plain).toContain("1 permission group is unused");
    expect(plain).not.toContain("<button");
    const linked = renderToStaticMarkup(
      h(AdminOverview, { ...props, onShowGroups: () => undefined }),
    );
    expect(linked).toContain(">Show groups</button>");
  });
});
