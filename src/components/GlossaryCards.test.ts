/**
 * Responsibility: Pins the Glossary page's term cards: how a card shows open
 *   or closed, marks the search, names its topic and offers related terms.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/GlossaryCards.tsx, react-dom/server,
 *   src/domain/glossaryTerms.ts.
 *
 * Server rendering runs no effects or handlers, so opening a card, copying a
 * link and moving focus between cards are pinned by the comfort e2e spec.
 */
// @vitest-environment node
import { createElement as h, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, it, vi } from "vitest";
import {
  glossaryEntry,
  groupByLetter,
  type TermId,
} from "../domain/glossaryTerms";
import { LetterSection, TermGrid, type CardView } from "./GlossaryCards";

vi.mock("@tanstack/react-router", () => ({
  Link: (props: { hash?: string; className?: string; children: ReactNode }) =>
    h(
      "a",
      { href: `#${props.hash}`, className: props.className },
      props.children,
    ),
}));

beforeAll(() => {
  vi.stubGlobal("window", { location: { origin: "https://app.test" } });
});

function view(extra: Partial<CardView> = {}): CardView {
  return {
    query: "",
    open: new Set<TermId>(),
    target: undefined,
    toggle: () => {},
    announce: () => {},
    ...extra,
  };
}

const render = (entries: string[], v: CardView) =>
  renderToStaticMarkup(
    h(TermGrid, {
      entries: entries.map((id) => glossaryEntry(id as TermId)),
      view: v,
    }),
  );

describe("term cards", () => {
  it("shows a card closed, with its details inert, until it is open", () => {
    const closed = render(["ia"], view());
    expect(closed).toContain('id="term-ia"');
    expect(closed).toContain('aria-expanded="false"');
    expect(closed).toContain('id="term-ia-more" inert=""');
    expect(closed).not.toContain("glossary-term lift open");
    const open = render(["ia"], view({ open: new Set<TermId>(["ia"]) }));
    expect(open).toContain('aria-expanded="true"');
    expect(open).not.toContain("inert");
    expect(open).toContain("glossary-term lift open");
  });

  it("highlights the term the address names", () => {
    expect(render(["ia", "ad"], view({ target: "ad" }))).toMatch(
      /glossary-term lift target[^>]*>.*id="term-ad"/,
    );
    expect(render(["ia"], view({ target: "ad" }))).not.toContain("target");
  });

  it("marks each search match in the term and its definition", () => {
    const html = render(["annual"], view({ query: "inspection" }));
    expect(html).toContain("Annual <mark>inspection</mark>");
    expect(html).toContain('class="glossary-def">The full <a');
    expect(html).toContain("<mark>inspection</mark></a>");
    expect(render(["annual"], view())).not.toContain("<mark>");
  });

  it("names the topic and lists related terms as links", () => {
    const html = render(["ia"], view({ open: new Set<TermId>(["ia"]) }));
    expect(html).toContain(
      '<span class="glossary-topic">People &amp; roles</span>',
    );
    expect(html).toContain("Related terms");
    expect(html).toContain('href="#term-a-and-p" class="glossary-chip"');
    expect(html).toContain('href="#term-annual" class="glossary-chip"');
    expect(html).toContain("Copy link");
  });

  it("leaves out Related terms when no definition links to or from a term", () => {
    const html = render(["aog"], view({ open: new Set<TermId>(["aog"]) }));
    expect(html).not.toContain("Related terms");
    expect(html).toContain("glossary-card-foot");
  });
});

describe("letter sections", () => {
  it("heads a letter's grid with the letter, or Numbers for #", () => {
    const [group] = groupByLetter([glossaryEntry("ia" as TermId)]);
    const html = renderToStaticMarkup(
      h(LetterSection, { group, headingId: "glossary-letter-I", view: view() }),
    );
    expect(html).toContain('<h2 id="glossary-letter-I" tabindex="-1">I</h2>');
    expect(html).toContain('data-letter="I"');
    const numbers = renderToStaticMarkup(
      h(LetterSection, {
        group: { letter: "#", entries: [glossaryEntry("100-hour" as TermId)] },
        headingId: "glossary-letter-numbers",
        view: view(),
      }),
    );
    expect(numbers).toContain(">Numbers</h2>");
  });
});
