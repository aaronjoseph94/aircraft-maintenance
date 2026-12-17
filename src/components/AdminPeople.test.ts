/**
 * Responsibility: Pins how the people list both Administration views share
 *   writes a person's groups, above all that a retired board group (ADR-0026)
 *   is listed as granting no access and leaves its only holder in the "no
 *   group" gap.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/AdminPeople.tsx, react-dom/server,
 *   tests/fixtures/retiredBoardGroups.ts.
 */
// @vitest-environment node
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Group, Member } from "../domain/model";
import {
  RETIRED_BOARD_KINDS,
  retiredBoardGroup,
} from "../../tests/fixtures/retiredBoardGroups";
import { PeopleTable, usePeopleView } from "./AdminPeople";

const PROGRAM = "program-a";
const PILOTS: Group = {
  id: "pilots",
  name: "Pilots",
  programUuid: PROGRAM,
  aircraftIds: [],
  permissions: ["read", "flight"],
};

function person(id: string, groupIds: string[], fields: Partial<Member> = {}) {
  return {
    id,
    name: `Person ${id}`,
    email: `${id}@example.test`,
    isAdmin: false,
    active: true,
    groupIds,
    ...fields,
  } satisfies Member;
}

function List(props: { members: Member[]; groups: Group[] }) {
  const view = usePeopleView(props.members, props.groups);
  return h(PeopleTable, { view, actions: () => null });
}

const rowOf = (html: string, name: string) =>
  html.match(new RegExp(`<tr[^>]*>(?:(?!</tr>)[^])*${name}[^]*?</tr>`))![0];

describe("the people list's groups column", () => {
  it.each(RETIRED_BOARD_KINDS)(
    "writes retired board group %s as no access and keeps its only holder in the gap",
    (kind) => {
      const retired = retiredBoardGroup(kind, PROGRAM, "aircraft-a");
      const html = renderToStaticMarkup(
        h(List, {
          members: [person("holder", [retired.id])],
          groups: [PILOTS, retired],
        }),
      );
      const row = rowOf(html, "Person holder");
      expect(row).toContain(`${retired.name} (Retired board group: no access)`);
      expect(row).toContain("No Flight Program groups assigned");
    },
  );

  it("lists an ordinary group by name and shows no gap beside a group that reads", () => {
    const retired = retiredBoardGroup("B1", PROGRAM, "aircraft-a");
    const html = renderToStaticMarkup(
      h(List, {
        members: [person("both", [retired.id, PILOTS.id])],
        groups: [PILOTS, retired],
      }),
    );
    const row = rowOf(html, "Person both");
    expect(row).toContain("<li>Pilots</li>");
    expect(row).toContain("Board (read-only) (Retired board group: no access)");
    expect(row).not.toContain("No Flight Program groups assigned");
  });
});
