/**
 * Responsibility: Pins what the shared Administration lists promise: ten
 *   rows to a page with a pager after that, the plain-language group card
 *   with its Delete group control, and the aircraft access table's counts
 *   and missing-group warning.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components (AdminGroupCards, AdminAircraftAccess,
 *   AdminOverview), react-dom/server, src/data/demo.ts (seed).
 */
// @vitest-environment node
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { demoSnapshot } from "../data/demo";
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
      group("board", { board: true }),
      group("all"),
      { ...pilots, programAdmin: true },
    ]);
    expect(html).toContain("Members get the read-only board view");
    expect(html).toContain("<dd>read</dd>");
    expect(html).toContain(
      "<dd>All program aircraft, including any added later</dd>",
    );
    expect(html).not.toContain("<dt>Menu</dt>");
    expect(html).toContain("<dd>Everything in this Flight Program</dd>");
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
