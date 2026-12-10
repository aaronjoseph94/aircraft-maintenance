/**
 * Responsibility: Pins how an Ask AI answer's Markdown is rendered: blocks,
 *   tables and their keyboard region, escaping of raw HTML, which links
 *   are links and how they behave, and the plain fallback.
 * Layer: Test. Vitest suite with server rendering; never shipped in the build.
 * Dependencies: src/components/Markdown.tsx, ./markdownParse, react-dom/server.
 */
// @vitest-environment node
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Markdown, type MarkdownProps } from "./Markdown";
import * as parser from "./markdownParse";

// The props of every <a> element created while rendering, so a click can be
// sent to its handler without a browser. Vitest compiles JSX for development,
// through jsxDEV.
type AnchorProps = { href: string; onClick?: (event: object) => void };
const created = vi.hoisted(() => ({ anchors: [] as unknown[] }));
vi.mock("react/jsx-dev-runtime", async (original) => {
  const runtime = await original<typeof import("react/jsx-dev-runtime")>();
  const jsxDEV: typeof runtime.jsxDEV = (type, props, ...rest) => {
    if (type === "a") created.anchors.push(props);
    return runtime.jsxDEV(type, props, ...rest);
  };
  return { ...runtime, jsxDEV };
});

const render = (element: ReactElement) => renderToStaticMarkup(element);
const html = (text: string, props: Partial<MarkdownProps> = {}) =>
  render(createElement(Markdown, { text, ...props }));

/** Renders and returns the markup with the anchors that were created. */
function renderWithAnchors(text: string, props: Partial<MarkdownProps>) {
  created.anchors = [];
  const markup = html(text, props);
  return { markup, anchors: created.anchors as AnchorProps[] };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("the component", () => {
  // The runner has no DOM to re-render in, so this pins the wrapper itself: a
  // memoised component skips a render whose text and callbacks are unchanged.
  it("is memoised, so a parent's re-render does not rebuild every answer", () => {
    expect(Markdown.$$typeof).toBe(Symbol.for("react.memo"));
  });
});

describe("blocks", () => {
  it.each([
    "[![a](https://evil.example/x.png)](https://good.example)",
    "[](/planning)",
    "[\u200b](/planning)",
    "[\u00ad](/planning)",
    "[\u2800](/planning)",
    "[` `](/planning)",
    "[x ![a](/b)](/c)",
  ])(
    "builds no link from a label that shows nothing or holds an image: %s",
    (source) => {
      const markup = html(source, { canOpen: () => true });
      expect(markup).toBe(`<div class="md"><p>${source}</p></div>`);
      expect(markup).not.toMatch(/<a\b|href=|<img/);
    },
  );

  it("shows a heading marker with no title, and a table with no row, as text", () => {
    expect(html("# ")).toBe('<div class="md"><p>#</p></div>');
    expect(html("| A | B |\n|---|---|")).toBe(
      '<div class="md"><p>| A | B |<br/>|---|---|</p></div>',
    );
  });

  it("renders paragraphs, and a single newline as a line break", () => {
    expect(html("First line\nsecond line\n\nNext paragraph")).toBe(
      '<div class="md"><p>First line<br/>second line</p><p>Next paragraph</p></div>',
    );
  });

  it("caps headings at h3, and makes #### and smaller an h4", () => {
    expect(html("# Big\n### Mid\n#### Small")).toBe(
      '<div class="md"><h3>Big</h3><h3>Mid</h3><h4>Small</h4></div>',
    );
  });

  it("renders bullet lists with a bold lead phrase", () => {
    expect(
      html("- **Annual inspection** due 15 Dec\n- **Oil change** overdue"),
    ).toBe(
      '<div class="md"><ul><li><strong>Annual inspection</strong> due 15 Dec</li>' +
        "<li><strong>Oil change</strong> overdue</li></ul></div>",
    );
  });

  it("renders numbered lists from their first number", () => {
    expect(html("1. One\n2. Two")).toContain(
      "<ol><li>One</li><li>Two</li></ol>",
    );
    expect(html("3. Three\n4. Four")).toContain('<ol start="3">');
  });

  it.each([
    [
      "3. foo\n7. bar\n2. baz",
      '<ol start="3"><li>foo</li><li value="7">bar</li><li value="2">baz</li></ol>',
    ],
    ["1. a\n3. b\n4. c", '<ol><li>a</li><li value="3">b</li><li>c</li></ol>'],
    ["1. a\n1. b", '<ol><li>a</li><li value="1">b</li></ol>'],
    ["4. a\n5. b\n6. c", '<ol start="4"><li>a</li><li>b</li><li>c</li></ol>'],
  ])(
    "shows each numbered item with the number it was written with: %j",
    (source, list) => {
      expect(html(source)).toBe(`<div class="md">${list}</div>`);
    },
  );

  it("nests an indented list under its item, and keeps a loose list whole", () => {
    expect(html("- Fleet\n  - N1\n  - N2\n\n- Shop")).toBe(
      '<div class="md"><ul><li>Fleet<ul><li>N1</li><li>N2</li></ul></li>' +
        "<li>Shop</li></ul></div>",
    );
  });

  it("joins a lazy continuation line to its item", () => {
    expect(html("- Due soon\nfor the annual")).toContain(
      "<li>Due soon<br/>for the annual</li>",
    );
  });

  it("renders fenced code literally, and a rule", () => {
    expect(html("```\n**not bold** <b>\n```\n\n---")).toBe(
      '<div class="md"><pre><code>**not bold** &lt;b&gt;</code></pre><hr/></div>',
    );
  });

  it.each([
    [
      "backticks around a word, then words",
      "```N123AB``` is grounded\nnext",
      '<div class="md"><p>``<code>N123AB</code>`` is grounded<br/>next</p></div>',
    ],
    [
      "closing backticks with words after them",
      "```\nx\n``` do not fly",
      '<div class="md"><pre><code>x\n``` do not fly</code></pre></div>',
    ],
    [
      "an opening line with a sentence",
      "``` this aircraft is grounded\ncode\n```",
      '<div class="md"><p>``` this aircraft is grounded<br/>code</p>' +
        "<pre><code></code></pre></div>",
    ],
  ])("never drops words beside backticks: %s", (_name, source, markup) => {
    expect(html(source)).toBe(markup);
  });

  it("shows a leading > as the character it is", () => {
    expect(html("> 60 psi is abnormal")).toBe(
      '<div class="md"><p>&gt; 60 psi is abnormal</p></div>',
    );
    expect(html("> Check the logbook\n> twice")).toBe(
      '<div class="md"><p>&gt; Check the logbook<br/>&gt; twice</p></div>',
    );
  });

  it("gives an empty container for blank input", () => {
    expect(html("  \n\n")).toBe('<div class="md"></div>');
  });
});

describe("tables", () => {
  const TABLE = [
    "| Item | Items due | Hours left |",
    "| --- | --- | --- |",
    "| Oil and filter change | 3 | 12.5 h |",
    "| ELT battery | 12 | 1,204 |",
  ].join("\n");

  it("is a named, focusable region so a keyboard user can scroll it", () => {
    expect(html(TABLE)).toContain(
      '<div class="md-table" role="region" aria-label="Table" tabindex="0"><table>',
    );
  });

  it("renders a table with column headers and right-aligned numeric columns", () => {
    const out = html(TABLE);
    expect(out).toContain(
      '<thead><tr><th scope="col">Item</th>' +
        '<th scope="col" class="md-right md-nowrap">Items due</th>',
    );
    expect(out).toContain(
      '<tr><td>Oil and filter change</td><td class="md-right md-nowrap">3</td>' +
        '<td class="md-right md-nowrap">12.5 h</td></tr>',
    );
  });

  it("keeps a column of short cells on one line and lets longer text wrap", () => {
    const out = html(
      "| Reg | Note |\n|---|---|\n| N101AB | Needs a new tire |",
    );
    expect(out).toContain(
      '<td class="md-nowrap">N101AB</td><td>Needs a new tire</td>',
    );
  });

  it("follows the separator's alignment over the numeric guess", () => {
    const out = html("| A | B | C |\n|:--|:-:|--:|\n| 1 | x | y |");
    expect(out).toContain(
      '<td class="md-nowrap">1</td><td class="md-center md-nowrap">x</td>' +
        '<td class="md-right md-nowrap">y</td>',
    );
  });

  it("keeps an escaped pipe inside its cell", () => {
    expect(html("| A |\n|---|\n| a \\| b |")).toContain(
      '<td class="md-nowrap">a | b</td>',
    );
  });

  it("ends at the first line without a pipe", () => {
    expect(html("| A |\n|---|\n| 1 |\nAfter")).toContain(
      "</table></div><p>After</p>",
    );
  });

  it.each([
    ["no separator row", "| A | B |\n| 1 | 2 |"],
    ["a separator of the wrong width", "| A | B |\n|---|\n| 1 | 2 |"],
    ["a separator that is not dashes", "| A | B |\n| x | y |"],
    [
      "an alignment row that is not an alignment",
      "| A |\n|:--<script>|\n| 1 |",
    ],
  ])("falls back to text with %s", (_case, source) => {
    const out = html(source);
    expect(out).not.toContain("<table");
    expect(out).toContain("<p>| A |");
  });

  it("shows a table with a row wider than its header as plain text, nothing cut", () => {
    const out = html("| A | B |\n| --- | --- |\n| 1 | 2 | 3 |");
    expect(out).not.toContain("<table");
    expect(out).toBe(
      '<div class="md"><p>| A | B |<br/>| --- | --- |<br/>| 1 | 2 | 3 |</p></div>',
    );
  });

  it("shows a table over the limits as code, in the same characters", () => {
    const nine = `|${"a|".repeat(9)}\n|${"-|".repeat(9)}\n|${"1|".repeat(9)}`;
    const out = html(nine);
    expect(out).not.toContain("<table");
    expect(out).toContain(`<pre><code>${nine}</code></pre>`);
  });
});

describe("inline marks", () => {
  it("renders strong, em, code and both underscore forms", () => {
    expect(html("**b** *i* _u_ __s__ `x*y`")).toBe(
      '<div class="md"><p><strong>b</strong> <em>i</em> <em>u</em> ' +
        "<strong>s</strong> <code>x*y</code></p></div>",
    );
  });

  it("leaves unmatched and spaced marks, snake_case and arithmetic as text", () => {
    expect(html("**open 2 * 3 * 4 part_number_1")).toBe(
      '<div class="md"><p>**open 2 * 3 * 4 part_number_1</p></div>',
    );
  });

  it("shows 2*3*4 as written, and reads emphasis between spaces and punctuation", () => {
    expect(html("Cost 2*3*4 units")).toBe(
      '<div class="md"><p>Cost 2*3*4 units</p></div>',
    );
    expect(html("A **bold** and *word*, (*here*).")).toBe(
      '<div class="md"><p>A <strong>bold</strong> and <em>word</em>, (<em>here</em>).</p></div>',
    );
  });

  // Characterizes current behaviour: see the parser test of the same name.
  it("Characterizes current behaviour: a path loses the backslash before a mark", () => {
    expect(html("C:\\_data\\.cfg and C:\\data")).toBe(
      '<div class="md"><p>C:_data.cfg and C:\\data</p></div>',
    );
  });

  it("Characterizes current behaviour: a sign before a number is a bullet", () => {
    expect(html("- 5 degrees")).toBe(
      '<div class="md"><ul><li>5 degrees</li></ul></div>',
    );
  });

  it("drops the backslash of an escape", () => {
    expect(html("\\*not em\\* \\# 3\\. ok")).toBe(
      '<div class="md"><p>*not em* # 3. ok</p></div>',
    );
  });

  it.each([
    "![N101AB on the ramp](https://x.example/p.png)",
    "![N101AB](/inspections?item=a)",
    "![N101AB](javascript:x)",
  ])(
    "shows the whole source of an image as text, and builds nothing from it: %s",
    (source) => {
      const markup = html(source, { canOpen: () => true });
      expect(markup).toBe(`<div class="md"><p>${source}</p></div>`);
      expect(markup).not.toMatch(/<(img|a)\b|src=|href=/);
    },
  );
});

describe("invisible characters", () => {
  it("keeps the numbers in order when a right-to-left mark sits before each", () => {
    expect(html("Hobbs \u200f12 \u200f34 hours left")).toBe(
      '<div class="md"><p>Hobbs 12 34 hours left</p></div>',
    );
  });

  it("prints the true host of a link whose label hides a zero-width character", () => {
    expect(html("[good.example\u200b](https://evil.example/)")).toBe(
      '<div class="md"><p><a href="https://evil.example/" target="_blank" rel="noopener noreferrer">good.example' +
        '<span class="md-host"> (evil.example)</span>' +
        '<span class="sr-only">, opens in a new tab</span></a></p></div>',
    );
  });

  it("does not repeat the host when a zero-width character is all that sets the label apart", () => {
    const out = html("[evil.example\u200b](https://evil.example/)");
    expect(out).not.toContain("md-host");
  });
});

describe("raw HTML is never markup", () => {
  const HOSTILE = [
    "<script>alert(1)</script>",
    "<img src=x onerror=alert(1)>",
    '<a href="javascript:alert(1)">x</a>',
    "<iframe src=//evil.example></iframe>",
    "<svg onload=alert(1)>",
    "<style>body{display:none}</style>",
    "<!-- comment -->",
    '<div style="x" id="y" class="z">w</div>',
  ];

  it.each(HOSTILE)("shows %s as its own characters", (source) => {
    const out = html(source);
    expect(out).toBe(
      `<div class="md"><p>${source.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;")}</p></div>`,
    );
  });

  it("holds none of the dangerous tags or event attributes in the markup", () => {
    const out = html(HOSTILE.join("\n\n"));
    for (const tag of ["script", "img", "iframe", "svg", "style"])
      expect(out).not.toMatch(new RegExp(`<${tag}[\\s>/]`, "i"));
    expect(out).not.toMatch(/<[a-z][^>]*\son[a-z]+=/i);
    expect(out).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  });

  it("shows an entity as the characters that were written", () => {
    expect(html("&lt;script&gt; &amp; &#60;")).toBe(
      '<div class="md"><p>&amp;lt;script&amp;gt; &amp;amp; &amp;#60;</p></div>',
    );
  });

  it("escapes HTML inside table cells, code and link labels", () => {
    const out = html(
      "| <b>x</b> |\n|---|\n| `<i>` |\n\n[<u>go</u>](/inspections)",
      { canOpen: () => true },
    );
    expect(out).not.toMatch(/<(b|i|u)>/);
    expect(out).toContain("&lt;b&gt;x&lt;/b&gt;");
    expect(out).toContain("&lt;u&gt;go&lt;/u&gt;");
  });

  it("builds only fixed attributes, never an id, style or event handler", () => {
    const out = html(
      [
        HOSTILE.join("\n"),
        "| A | B |\n|:--|--:|\n| 1 | 2 |",
        "- [a](/x) [b](https://example.org/y) `code`",
        "3. foo\n7. bar\n2. baz",
      ].join("\n\n"),
      { canOpen: () => true },
    );
    const attributes = new Set(
      [...out.matchAll(/<[a-z0-9]+((?:\s[^>]*)?)>/g)].flatMap((tag) =>
        [...tag[1].matchAll(/\s([a-z-]+)=/g)].map((attribute) => attribute[1]),
      ),
    );
    expect([...attributes].sort()).toEqual([
      "aria-label",
      "class",
      "href",
      "rel",
      "role",
      "scope",
      "start",
      "tabindex",
      "target",
      "value",
    ]);
  });

  it("has no live region and no dialog role around an answer", () => {
    const out = html("# Title\n\n- a\n\n| A |\n|---|\n| 1 |", {
      canOpen: () => true,
    });
    expect(out).not.toMatch(/aria-live|role="(status|alert|log|dialog)"/);
  });
});

describe("in-app links", () => {
  const SOURCE = "Open [Inspections](/inspections?item=abc).";

  it("show only their words when no canOpen is given", () => {
    expect(html(SOURCE)).toBe('<div class="md"><p>Open Inspections.</p></div>');
  });

  it("show only their words when canOpen refuses the path, and ask it with the path", () => {
    const canOpen = vi.fn(() => false);
    expect(html(SOURCE, { canOpen })).toBe(
      '<div class="md"><p>Open Inspections.</p></div>',
    );
    expect(canOpen).toHaveBeenCalledWith("/inspections?item=abc");
  });

  // The type says boolean, but an async check or a loosely typed one can hand
  // back anything; only true is a yes, so a person is never shown a link on a
  // value that merely looks like one.
  it.each([
    ["a Promise", () => Promise.resolve(true)],
    ["a string", () => "yes"],
    ["a number", () => 1],
    ["an object", () => ({})],
    ["an array", () => []],
    ["undefined", () => undefined],
    ["null", () => null],
  ])("show only their words when canOpen returns %s", (_what, canOpen) => {
    expect(
      html(SOURCE, { canOpen: canOpen as unknown as MarkdownProps["canOpen"] }),
    ).toBe('<div class="md"><p>Open Inspections.</p></div>');
  });

  it("are a link in the same tab when canOpen allows the path", () => {
    expect(html(SOURCE, { canOpen: () => true })).toBe(
      '<div class="md"><p>Open <a href="/inspections?item=abc">Inspections</a>.</p></div>',
    );
  });

  it("are decided per path", () => {
    const out = html("[a](/inspections) [b](/manuals/abc)", {
      canOpen: (path) => path === "/manuals/abc",
    });
    expect(out).toBe(
      '<div class="md"><p>a <a href="/manuals/abc">b</a></p></div>',
    );
  });

  it("show only their words when canOpen throws, and nothing else is lost", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const canOpen = vi.fn(() => {
      throw new Error("route table not ready");
    });
    const out = html("[a](/x) and [b](/y) [c](https://example.org/z)", {
      canOpen,
    });
    expect(canOpen).toHaveBeenCalledTimes(2);
    expect(out).toContain("<p>a and b <a ");
    expect(out).toContain('href="https://example.org/z"');
    expect(out).not.toContain('href="/x"');
    expect(out).not.toContain("route table not ready");
    expect(log).not.toHaveBeenCalled();
  });

  const click = (init: object) => ({
    button: 0,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    preventDefault: vi.fn(),
    ...init,
  });

  function openLink(onNavigate?: (path: string) => void) {
    const { anchors } = renderWithAnchors(SOURCE, {
      canOpen: () => true,
      onNavigate,
    });
    expect(anchors).toHaveLength(1);
    return anchors[0];
  }

  it("go to onNavigate once, with the exact path, on a plain click", () => {
    const onNavigate = vi.fn();
    const event = click({});
    openLink(onNavigate).onClick?.(event);
    expect(onNavigate).toHaveBeenCalledTimes(1);
    expect(onNavigate).toHaveBeenCalledWith("/inspections?item=abc");
    expect(event.preventDefault).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["control", { ctrlKey: true }],
    ["meta", { metaKey: true }],
    ["shift", { shiftKey: true }],
    ["alt", { altKey: true }],
    ["middle", { button: 1 }],
    ["right", { button: 2 }],
  ])("keep the browser's meaning on a %s click", (_name, init) => {
    const onNavigate = vi.fn();
    const event = click(init);
    openLink(onNavigate).onClick?.(event);
    expect(onNavigate).not.toHaveBeenCalled();
    expect(event.preventDefault).not.toHaveBeenCalled();
  });

  it("load the page as a link does when there is no onNavigate", () => {
    const event = click({});
    openLink(undefined).onClick?.(event);
    expect(event.preventDefault).not.toHaveBeenCalled();
  });
});

describe("outside links", () => {
  const HIDDEN = '<span class="sr-only">, opens in a new tab</span>';

  it("open in a new tab without an opener or referrer, and show their host", () => {
    expect(html("[FAA](https://www.faa.gov/regulations)")).toBe(
      '<div class="md"><p><a href="https://www.faa.gov/regulations" target="_blank" rel="noopener noreferrer">FAA' +
        '<span class="md-host"> (www.faa.gov)</span>' +
        `${HIDDEN}</a></p></div>`,
    );
  });

  it("are a link whether or not canOpen is given", () => {
    expect(
      html("[a](https://example.org/x)", { canOpen: () => false }),
    ).toContain(
      '<a href="https://example.org/x" target="_blank" rel="noopener noreferrer">',
    );
  });

  it.each([
    ["the host", "[example.org](https://example.org/a?b=c)"],
    ["the host in other case", "[ Example.ORG ](https://example.org/a)"],
    [
      "the address",
      "[https://example.org/a?b=c#d](https://example.org/a?b=c#d)",
    ],
    [
      "the address without its slash",
      "[https://example.org](https://example.org)",
    ],
  ])("do not repeat the host when the label is %s", (_what, source) => {
    const out = html(source);
    expect(out).not.toContain("md-host");
    expect(out).toContain(HIDDEN);
  });

  it("show the host when the label only contains it", () => {
    expect(html("[example.org site](https://example.org/a)")).toContain(
      '<span class="md-host"> (example.org)</span>',
    );
  });

  it("show the ASCII form of an international host", () => {
    expect(html("[Stadt](https://münchen.de/)")).toContain(
      '<span class="md-host"> (xn--mnchen-3ya.de)</span>',
    );
  });

  it("carry the opener-safe attributes on every outside link", () => {
    const out = html("[a](https://a.example/1) and [b](https://b.example/2)");
    expect(out.match(/<a /g)).toHaveLength(2);
    expect(
      out.match(/target="_blank" rel="noopener noreferrer"/g),
    ).toHaveLength(2);
    expect(out.match(/opens in a new tab/g)).toHaveLength(2);
  });
});

describe("refused links", () => {
  const escaped = (text: string) =>
    text
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");

  it.each([
    "javascript:alert(1)",
    "JavaScript:alert(1)",
    "data:text/html,<b>x</b>",
    "http://example.com",
    "mailto:ops@example.org",
    "//evil.example",
    "https://user:pw@example.com",
    "https://example.com:8443/",
    "https://127.0.0.1/",
    "vbscript:x",
    "docs/wiki/Home.md",
    "/a/../b",
    "/a//b",
  ])("show the whole source of a link to %s as text, with no link", (url) => {
    const out = html(`[click](${url})`, { canOpen: () => true });
    expect(out).toBe(`<div class="md"><p>[click](${escaped(url)})</p></div>`);
    expect(parser.safeHref(url)).toBeNull();
  });

  it.each([
    [
      "a parenthesis in the target",
      "See [x](https://en.wikipedia.org/wiki/A_(b)) now",
    ],
    ["a title", 'See [x](/inspections "all of them") now'],
    ["a citation", "see 91.409[a](1) now"],
  ])("show a link with %s as written", (_what, source) => {
    const out = html(source, { canOpen: () => true });
    expect(out).toBe(`<div class="md"><p>${escaped(source)}</p></div>`);
  });
});

describe("text that is not a string", () => {
  it.each([
    ["undefined", undefined],
    ["null", null],
    ["a number", 42],
    ["an object", { toString: () => "**x**" }],
  ])("shows an empty answer, and does not throw, for %s", (_name, value) => {
    expect(html(value as unknown as string)).toBe('<div class="md"></div>');
  });
});

describe("the plain fallback", () => {
  /** The elements in a rendering: every opening tag. */
  const elementCount = (markup: string) => markup.match(/<[a-z]/g)?.length;

  it("shows an answer over 24,000 characters as one block of plain text, nothing cut", () => {
    const body = "x".repeat(24_000);
    const source = `**bold** [a](/x) # head\n\n${body}\nlast line`;
    const out = html(source, { canOpen: () => true });
    expect(out).toBe(`<div class="md"><p class="md-plain">${source}</p></div>`);
  });

  it("shows an answer of 24,000 characters formatted", () => {
    const out = html(`**bold** ${"x".repeat(23_991)}`);
    expect(out).toContain("<strong>bold</strong>");
  });

  it("shows an answer of more than 3,000 nodes as one block of plain text", () => {
    const source = Array(3001).fill("---").join("\n");
    const out = html(source);
    expect(out).not.toContain("<hr");
    expect(out).toBe(`<div class="md"><p class="md-plain">${source}</p></div>`);
  });

  it.each([
    ["12,000 lines of one letter", "a\n".repeat(12_000)],
    ["8,000 empty list items", "- \n".repeat(8000)],
  ])("is two elements however long the answer is: %s", (_name, source) => {
    const out = html(source);
    expect(elementCount(out)).toBe(2);
    expect(out).not.toContain("<br");
    expect(out.startsWith('<div class="md"><p class="md-plain">')).toBe(true);
    expect(out).toBe(`<div class="md"><p class="md-plain">${source}</p></div>`);
  });

  it("shows plain text when the parser throws, and shows no error", () => {
    const spy = vi.spyOn(parser, "parseMarkdown").mockImplementation(() => {
      throw new Error("secret detail");
    });
    const out = html("**a**\n\n[b](/x)", { canOpen: () => true });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(out).toBe(
      '<div class="md"><p class="md-plain">**a**\n\n[b](/x)</p></div>',
    );
    expect(out).not.toContain("secret detail");
  });

  it("does not log when it falls back", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(parser, "parseMarkdown").mockImplementation(() => {
      throw new Error("x");
    });
    html("text");
    expect(log).not.toHaveBeenCalled();
  });
});
