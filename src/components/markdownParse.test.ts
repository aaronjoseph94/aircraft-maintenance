/**
 * Responsibility: Pins the Markdown parser an Ask AI answer passes through:
 *   block and inline shapes, the size limits at and just over each, input
 *   cleaning, linear cost on hostile text, and malformed input.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/markdownParse.ts.
 *
 * Limits are written as numbers here, not imported: a test that reads the
 * constant it checks passes when that constant is changed.
 */
// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  parseBlocks,
  parseInline,
  parseMarkdown,
  plainParagraphs,
  type Block,
  type Inline,
} from "./markdownParse";

type BlockOf<K extends Block["kind"]> = Extract<Block, { kind: K }>;

/** The one block `source` parses to, which must be of the given kind. */
function blockOf<K extends Block["kind"]>(
  source: string,
  kind: K,
  parse: (text: string) => Block[] = parseBlocks,
): BlockOf<K> {
  const blocks = parse(source);
  const block = blocks[0];
  if (blocks.length !== 1 || block.kind !== kind)
    throw new Error(`Expected one ${kind}, got ${JSON.stringify(blocks)}`);
  return block as BlockOf<K>;
}

/** The characters an inline run shows; a line break shows as "\n". */
function inlineChars(nodes: Inline[]): string {
  return nodes
    .map((node) => {
      if (node.kind === "text" || node.kind === "code") return node.text;
      return node.kind === "break" ? "\n" : inlineChars(node.children);
    })
    .join("");
}

/** The characters of every block, in reading order, one block per line. */
function blockChars(blocks: Block[]): string {
  return blocks.map(oneBlockChars).join("\n");
}

function oneBlockChars(block: Block): string {
  switch (block.kind) {
    case "paragraph":
    case "heading":
      return inlineChars(block.content);
    case "code":
      return block.text;
    case "rule":
      return "---";
    case "list":
      return block.items
        .map(
          (item) => `${inlineChars(item.content)}${blockChars(item.children)}`,
        )
        .join("\n");
    case "table":
      return [block.header, ...block.rows]
        .map((row) => row.map(inlineChars).join(" | "))
        .join("\n");
  }
}

/** How many lists deep the deepest nested list goes. */
function listDepth(blocks: Block[]): number {
  return Math.max(
    0,
    ...blocks.map((block) =>
      block.kind === "list"
        ? 1 + Math.max(0, ...block.items.map((i) => listDepth(i.children)))
        : 0,
    ),
  );
}

/** Every node of a tree, objects and arrays alike, depth first. */
function walk(value: unknown, visit: (node: Record<string, unknown>) => void) {
  if (Array.isArray(value)) value.forEach((item) => walk(item, visit));
  else if (value !== null && typeof value === "object") {
    visit(value as Record<string, unknown>);
    Object.values(value).forEach((item) => walk(item, visit));
  }
}

describe("headings", () => {
  it.each([
    ["# a", 3],
    ["## a", 3],
    ["### a", 3],
    ["#### a", 4],
    ["##### a", 4],
    ["###### a", 4],
  ])("reads %j as a level %i heading", (source, level) => {
    expect(blockOf(source, "heading")).toMatchObject({ level });
  });

  it.each(["#a", "####### a", "# a"])(
    "reads %j as a paragraph: it needs one to six # and a space",
    (source) => {
      expect(blockOf(source, "paragraph").content).toEqual([
        { kind: "text", text: source },
      ]);
    },
  );

  it.each([
    ["# Title ##", "Title"],
    ["# Title ###  ", "Title"],
    ["# Title#", "Title#"],
    ["# a # b", "a # b"],
    ["# ###", "###"],
    ["#  spaced   out  ", "spaced   out"],
  ])("shows %j as the heading %j", (source, text) => {
    expect(inlineChars(blockOf(source, "heading").content)).toBe(text);
  });

  it("Characterizes current behaviour: a marker alone is an empty heading", () => {
    expect(blockOf("# ", "heading").content).toEqual([]);
  });

  it("keeps inline marks in a heading", () => {
    expect(blockOf("## Due **now**", "heading").content).toMatchObject([
      { kind: "text", text: "Due " },
      { kind: "strong" },
    ]);
  });
});

describe("paragraphs, rules and code", () => {
  it("splits paragraphs on blank lines and breaks on a single newline", () => {
    const blocks = parseBlocks("First line\nsecond line\n\nNext paragraph");
    expect(blocks.map((b) => b.kind)).toEqual(["paragraph", "paragraph"]);
    expect(blockChars(blocks)).toBe("First line\nsecond line\nNext paragraph");
    expect(blockOf("a\nb", "paragraph").content[1]).toEqual({ kind: "break" });
  });

  it("reads a quote as its text", () => {
    expect(blockChars(parseBlocks("> Check the logbook\n> twice"))).toBe(
      "Check the logbook\ntwice",
    );
  });

  it.each(["---", "***", "___", "- - -", "  ***", "-----"])(
    "reads %j as a rule",
    (source) => {
      expect(parseBlocks(source)).toEqual([{ kind: "rule" }]);
    },
  );

  it("keeps fenced code literal and drops the fence line's language word", () => {
    expect(blockOf("```ts\n**not bold** <b>\n```", "code").text).toBe(
      "**not bold** <b>",
    );
  });

  it("ends an unterminated fence at the end of the answer", () => {
    expect(blockOf("```\nline one\nline two", "code").text).toBe(
      "line one\nline two",
    );
  });
});

describe("lists", () => {
  it("reads bullets and numbers, and numbers from the first one's value", () => {
    expect(blockOf("- a\n- b", "list")).toMatchObject({
      ordered: false,
      start: 1,
    });
    expect(blockOf("3. a\n4. b", "list")).toMatchObject({
      ordered: true,
      start: 3,
    });
    expect(blockOf("2) a", "list")).toMatchObject({ ordered: true, start: 2 });
  });

  it("nests an indented list under its item and keeps a loose list whole", () => {
    const list = blockOf("- Fleet\n  - N1\n  - N2\n\n- Shop", "list");
    expect(list.items.map((item) => inlineChars(item.content))).toEqual([
      "Fleet",
      "Shop",
    ]);
    expect(blockChars(list.items[0].children)).toBe("N1\nN2");
  });

  it("joins a lazy continuation line to its item", () => {
    const list = blockOf("- Due soon\nfor the annual", "list");
    expect(inlineChars(list.items[0].content)).toBe("Due soon\nfor the annual");
  });

  it("ends a list at a different kind of list", () => {
    const blocks = parseBlocks("- a\n1. b");
    expect(blocks.map((b) => b.kind === "list" && b.ordered)).toEqual([
      false,
      true,
    ]);
  });

  it("ends a list at unindented text after a blank line", () => {
    const blocks = parseBlocks("- a\n\nAfter");
    expect(blocks.map((b) => b.kind)).toEqual(["list", "paragraph"]);
  });

  it("ends a list at a blank line before a different kind of item", () => {
    const blocks = parseBlocks("- a\n\n1. b");
    expect(blocks.map((b) => b.kind)).toEqual(["list", "list"]);
  });

  it("keeps indented text after a blank line in the item", () => {
    const list = blockOf("- a\n\n  more", "list");
    expect(blockChars(list.items[0].children)).toBe("more");
  });

  it("skips a long run of blank lines in one step", () => {
    const list = blockOf(`- a${"\n".repeat(5000)}- b`, "list");
    expect(list.items).toHaveLength(2);
  });

  it("Characterizes current behaviour: blank lines inside an item's nested text are dropped", () => {
    const list = blockOf("- a\n  one\n\n  two", "list");
    expect(blockChars(list.items[0].children)).toBe("one\ntwo");
  });

  it("ends the list at a line that starts another block", () => {
    const blocks = parseBlocks("- a\n# Heading");
    expect(blocks.map((b) => b.kind)).toEqual(["list", "heading"]);
  });

  it("reads a marker with nothing after it as text of the item before it", () => {
    expect(blockChars(parseBlocks("- a\n-"))).toBe("a\n-");
  });
});

describe("tables", () => {
  it("reads header, separator and rows, and ends at the first line without a pipe", () => {
    const blocks = parseBlocks("| A | B |\n|---|---|\n| 1 | 2 |\nAfter");
    expect(blocks.map((b) => b.kind)).toEqual(["table", "paragraph"]);
    expect(blockChars(blocks.slice(0, 1))).toBe("A | B\n1 | 2");
  });

  it("starts a table straight after a paragraph line", () => {
    const blocks = parseBlocks("Intro\n| A |\n|---|\n| 1 |");
    expect(blocks.map((b) => b.kind)).toEqual(["paragraph", "table"]);
  });

  it("follows the separator's alignment over the numeric guess", () => {
    const table = blockOf(
      "| A | B | C |\n|:--|:-:|--:|\n| 1 | 2 | 3 |",
      "table",
    );
    expect(table.align).toEqual(["left", "center", "right"]);
  });

  it("right-aligns numbers with a unit, money and percentages; left-aligns dates", () => {
    const numbers = blockOf(
      "| Cost | Used | Left |\n|---|---|---|\n| $1,200.50 | 45% | 12.5 h |\n| $80 | 100% | 3 hrs |",
      "table",
    );
    expect(numbers.align).toEqual(["right", "right", "right"]);
    const text = blockOf(
      "| Reg | Due | Mixed |\n|---|---|---|\n| N1 | 2026-12-01 | 4 |\n| N2 | 18 Dec | none |",
      "table",
    );
    expect(text.align).toEqual(["left", "left", "left"]);
  });

  it("keeps a number column right-aligned through a dash, n/a or blank", () => {
    const table = blockOf(
      "| Hours |\n|---|\n| 12.4 |\n| — |\n| n/a |\n| 6 |",
      "table",
    );
    expect(table.align).toEqual(["right"]);
  });

  it("Characterizes current behaviour: pads a short row and cuts a long one to the header's width", () => {
    const table = blockOf(
      "| A | B |\n|---|---|\n| 1 |\n| 1 | 2 | 3 |",
      "table",
    );
    expect(table.rows.map((row) => row.map(inlineChars))).toEqual([
      ["1", ""],
      ["1", "2"],
    ]);
  });

  it("keeps an escaped pipe inside its cell", () => {
    const table = blockOf("| A |\n|---|\n| a \\| b |", "table");
    expect(inlineChars(table.rows[0][0])).toBe("a | b");
  });

  it.each([
    ["no separator row", "| A | B |\n| 1 | 2 |"],
    ["a separator of the wrong width", "| A | B |\n|---|\n| 1 | 2 |"],
    ["a separator that is not dashes", "| A | B |\n| x | y |"],
    ["an alignment row with a tag in it", "| A |\n|:--<script>|\n| 1 |"],
  ])("is text with %s", (_case, source) => {
    expect(parseBlocks(source).map((b) => b.kind)).toEqual(["paragraph"]);
    expect(blockChars(parseBlocks(source))).toBe(source);
  });
});

describe("inline marks", () => {
  it("reads strong, em, code and both underscore forms", () => {
    expect(parseInline("**b** *i* _u_ __s__ `x*y`")).toMatchObject([
      { kind: "strong", children: [{ text: "b" }] },
      { kind: "text", text: " " },
      { kind: "em", children: [{ text: "i" }] },
      { kind: "text", text: " " },
      { kind: "em", children: [{ text: "u" }] },
      { kind: "text", text: " " },
      { kind: "strong", children: [{ text: "s" }] },
      { kind: "text", text: " " },
      { kind: "code", text: "x*y" },
    ]);
  });

  it("nests marks inside strong", () => {
    expect(parseInline("**due *soon***")[0]).toMatchObject({
      kind: "strong",
      children: [{ kind: "text", text: "due " }, { kind: "em" }],
    });
  });

  it.each([
    "**open 2 * 3 * 4 part_number_1",
    "**",
    "*a",
    "_c",
    "a ** b **",
    "5 * 6",
    "`",
    "``",
  ])("leaves %j as text", (source) => {
    expect(parseInline(source)).toEqual([{ kind: "text", text: source }]);
  });

  it("drops the backslash of an escape and shows the character", () => {
    expect(parseInline("\\*not em\\* \\# 3\\. ok")).toEqual([
      { kind: "text", text: "*not em* # 3. ok" },
    ]);
  });

  it("shows an image's alternative text instead of the image", () => {
    expect(
      parseInline("![N101AB on the ramp](https://x.example/p.png)"),
    ).toEqual([{ kind: "text", text: "N101AB on the ramp" }]);
  });

  it("reads a newline as a line break", () => {
    expect(parseInline("a\nb")).toEqual([
      { kind: "text", text: "a" },
      { kind: "break" },
      { kind: "text", text: "b" },
    ]);
  });
});

describe("limits: each is formatted at the limit and plain just over it", () => {
  const formatted = (blocks: Block[]) =>
    blocks.some((b) => b.kind !== "paragraph");

  it("answer length: 24,000 characters are formatted, 24,001 are plain paragraphs", () => {
    const atLimit = `**b** ${"x".repeat(23_994)}`;
    expect(atLimit).toHaveLength(24_000);
    expect(
      blockOf(atLimit, "paragraph", parseMarkdown).content[0],
    ).toMatchObject({
      kind: "strong",
    });
    const over = `${atLimit}x`;
    expect(blockOf(over, "paragraph", parseMarkdown).content).toEqual([
      { kind: "text", text: over },
    ]);
  });

  it("answer length is counted after control characters are removed", () => {
    const atLimit = `**b** ${"x".repeat(23_994)}`;
    const withControls = `${atLimit}\u0000\u202e`;
    expect(withControls).toHaveLength(24_002);
    expect(
      blockOf(withControls, "paragraph", parseMarkdown).content[0],
    ).toMatchObject({
      kind: "strong",
    });
  });

  it("list depth: four nested lists are formatted, a fifth stays as text in the fourth", () => {
    const levels = (count: number) =>
      Array.from(
        { length: count },
        (_, i) => `${"  ".repeat(i)}- level${i + 1}`,
      ).join("\n");
    expect(listDepth(parseBlocks(levels(4)))).toBe(4);
    const five = parseBlocks(levels(5));
    expect(listDepth(five)).toBe(4);
    expect(blockChars(five)).toBe("level1level2level3level4\n- level5");
  });

  it("list depth: lines under the fourth item keep their characters in its text", () => {
    const source = "- a\n  - b\n    - c\n      - d\n        - e\n          - f";
    let list = blockOf(source, "list");
    for (let level = 1; level < 4; level++) {
      const child = list.items[0].children[0];
      if (child.kind !== "list")
        throw new Error(`No list at level ${level + 1}`);
      list = child;
    }
    expect(list.items[0].children).toEqual([]);
    expect(inlineChars(list.items[0].content)).toBe("d\n- e\n- f");
  });

  it("inline depth: a mark opens at depth 5 and is literal text at depth 6", () => {
    expect(parseInline("**a**", 5)).toMatchObject([{ kind: "strong" }]);
    expect(parseInline("**a**", 6)).toEqual([{ kind: "text", text: "**a**" }]);
    expect(parseInline("*a*", 5)).toMatchObject([{ kind: "em" }]);
    expect(parseInline("*a*", 6)).toEqual([{ kind: "text", text: "*a*" }]);
    expect(parseInline("[a](/x)", 5)).toMatchObject([{ kind: "link" }]);
    expect(parseInline("[a](/x)", 6)).toEqual([
      { kind: "text", text: "[a](/x)" },
    ]);
  });

  it("inline depth: Characterizes current behaviour: text cannot nest past five marks", () => {
    const chain = "[**a *b __c _d_ c__ b* a**](/x)";
    const deepest = (nodes: Inline[]): number =>
      Math.max(
        0,
        ...nodes.map((n) => ("children" in n ? 1 + deepest(n.children) : 0)),
      );
    expect(deepest(parseInline(chain))).toBe(5);
  });

  it("table columns: eight are a table, nine are the table's source lines as code", () => {
    const table = (columns: number) =>
      [
        `|${"a|".repeat(columns)}`,
        `|${"-|".repeat(columns)}`,
        `|${"1|".repeat(columns)}`,
      ].join("\n");
    expect(blockOf(table(8), "table").align).toHaveLength(8);
    expect(blockOf(table(9), "code").text).toBe(table(9));
  });

  it("table rows: 60 body rows are a table, 61 are the table's source lines as code", () => {
    const table = (rows: number) =>
      [
        "| A |",
        "|---|",
        ...Array.from({ length: rows }, (_, i) => `| ${i} |`),
      ].join("\n");
    expect(blockOf(table(60), "table").rows).toHaveLength(60);
    expect(blockOf(table(61), "code").text).toBe(table(61));
  });

  it("table limits do not swallow the text after the table", () => {
    const rows = Array.from({ length: 61 }, (_, i) => `| ${i} |`).join("\n");
    const blocks = parseBlocks(`| A |\n|---|\n${rows}\nAfter`);
    expect(blocks.map((b) => b.kind)).toEqual(["code", "paragraph"]);
  });

  it("nodes: 3,000 blocks are formatted, 3,001 are plain paragraphs of the same text", () => {
    const rules = (count: number) => Array(count).fill("---").join("\n");
    expect(parseMarkdown(rules(3000))).toHaveLength(3000);
    const over = parseMarkdown(rules(3001));
    expect(over).toHaveLength(1);
    expect(blockChars(over)).toBe(rules(3001));
    expect(formatted(over)).toBe(false);
  });

  it("nodes: inline nodes count, 1,500 code spans are the limit and 1,501 are over", () => {
    const spans = (count: number) => Array(count).fill("`a`").join(" ");
    const atLimit = blockOf(spans(1500), "paragraph", parseMarkdown).content;
    expect(atLimit.filter((n) => n.kind === "code")).toHaveLength(1500);
    const over = blockOf(spans(1501), "paragraph", parseMarkdown).content;
    expect(over).toEqual([{ kind: "text", text: spans(1501) }]);
  });

  it("nodes: table cells count, 24 one-column tables of 60 rows are the limit and 25 are over", () => {
    const table = ["| a |", "|---|", ...Array(60).fill("| a |")].join("\n");
    const tables = (count: number) => Array(count).fill(table).join("\n\n");
    expect(parseMarkdown(tables(24)).every((b) => b.kind === "table")).toBe(
      true,
    );
    expect(parseMarkdown(tables(25)).every((b) => b.kind === "paragraph")).toBe(
      true,
    );
  });
});

describe("input cleaning", () => {
  it("turns \\r\\n and \\r into line breaks", () => {
    expect(blockChars(parseBlocks("a\r\nb\rc"))).toBe("a\nb\nc");
  });

  it("turns a tab into one space", () => {
    expect(blockChars(parseBlocks("a\tb"))).toBe("a b");
  });

  it.each([
    ["NUL", "\u0000"],
    ["a C0 control", "\u0001"],
    ["backspace", "\u0008"],
    ["vertical tab", "\u000b"],
    ["form feed", "\u000c"],
    ["unit separator", "\u001f"],
    ["DEL", "\u007f"],
    ["left-to-right embedding", "\u202a"],
    ["right-to-left override", "\u202e"],
    ["left-to-right isolate", "\u2066"],
    ["pop directional isolate", "\u2069"],
  ])("removes %s before parsing", (_name, character) => {
    expect(blockChars(parseBlocks(`ab${character}cd`))).toBe("abcd");
    expect(blockChars(parseMarkdown(`ab${character}cd`))).toBe("abcd");
  });

  it("keeps the characters just outside the removed ranges", () => {
    const kept = "    ⁥⁪";
    expect(blockChars(parseBlocks(`a${kept}b`))).toBe(`a${kept}b`);
  });

  it("removes a bidirectional override from a link label", () => {
    const link = blockOf("[go\u202etxet](/x)", "paragraph").content[0];
    expect(link).toMatchObject({
      kind: "link",
      children: [{ text: "gotxet" }],
    });
  });

  it("lets a NUL neither become a pipe nor make a table cell", () => {
    const table = blockOf("| A | B |\n|---|---|\n| 1\u0000| 2 |", "table");
    expect(table.rows[0].map(inlineChars)).toEqual(["1", "2"]);
  });

  it("keeps an escaped pipe a pipe when a NUL sits beside it", () => {
    const table = blockOf("| A |\n|---|\n| a\u0000 \\| b |", "table");
    expect(table.rows[0].map(inlineChars)).toEqual(["a | b"]);
  });
});

describe("cost on hostile text is linear", () => {
  const SIZE = 200_000;
  const LIMIT_MS = 2000;
  const repeated = (piece: string) => piece.repeat(SIZE).slice(0, SIZE);
  const staircase = () =>
    Array.from({ length: 700 }, (_, i) => `${" ".repeat(i)}- x`)
      .join("\n")
      .slice(0, SIZE);

  const HOSTILE: [string, () => string][] = [
    [
      "a heading with a long run of spaces",
      () => `# a${" ".repeat(SIZE - 5)}b`,
    ],
    [
      "a list with a very long blank run",
      () => `- a${"\n".repeat(SIZE - 6)}- b`,
    ],
    [
      "a blank run after a list, then text",
      () => `- a\n${"\n".repeat(SIZE - 8)}text`,
    ],
    ["200,000 open brackets", () => repeated("[")],
    ["bracket pairs", () => repeated("[]")],
    ["unterminated links", () => repeated("[a](")],
    ["image openers", () => repeated("![")],
    ["a run of stars", () => repeated("*")],
    ["a run of underscores", () => repeated("_")],
    ["unclosed emphasis", () => repeated("*a ")],
    ["a staircase of indented list items", staircase],
    [
      "a header with 100,000 columns",
      () => `|${repeated("a|")}\n|${repeated("-|")}`,
    ],
    [
      "200,000 one-cell rows under a table head",
      () => `| A |\n|---|\n${repeated("|a\n")}`,
    ],
    ["a rule-like line that fails at the end", () => `${repeated("- ")}x`],
  ];

  it.each(HOSTILE)("parses %s in under two seconds", (_name, build) => {
    const source = build();
    expect(source.length).toBeGreaterThanOrEqual(SIZE - 10);
    const started = performance.now();
    parseBlocks(source);
    expect(performance.now() - started).toBeLessThan(LIMIT_MS);
  });
});

describe("malformed input never throws and keeps its characters", () => {
  // What the reader sees, less the marks the parser consumed: a refused
  // link's brackets and target, a list's markers, a fence line.
  it.each([
    ["an unterminated link", "[a](b", "[a](b"],
    ["a link with no target", "[a]()", "a"],
    ["a link split over two lines", "[a](x\ny)", "[a](x\ny)"],
    ["a label split over two lines", "[a\nb](x)x", "[a\nb](x)x"],
    ["an unterminated image", "![alt", "![alt"],
    ["an unterminated emphasis", "a **b and *c", "a **b and *c"],
    ["a lone strong mark", "**", "**"],
    ["an unterminated code span", "a `b", "a `b"],
    [
      "a table without a separator",
      "| A | B |\n| 1 | 2 |",
      "| A | B |\n| 1 | 2 |",
    ],
    [
      "a separator with the wrong column count",
      "| A | B |\n|---|\n| 1 | 2 |",
      "| A | B |\n|---|\n| 1 | 2 |",
    ],
    ["a list that ends in a marker", "- a\n-", "a\n-"],
    ["a numbered list that ends in a marker", "1. a\n2.", "a\n2."],
    ["5,000 open brackets", "[".repeat(5000), "[".repeat(5000)],
    [
      "raw HTML",
      "<script>alert(1)</script> <img src=x onerror=y>",
      "<script>alert(1)</script> <img src=x onerror=y>",
    ],
  ])("%s", (_name, source, shown) => {
    expect(blockChars(parseBlocks(source))).toBe(shown);
    expect(blockChars(parseMarkdown(source))).toBe(shown);
  });

  it("keeps the words of an unterminated fence, less its fence line", () => {
    expect(blockChars(parseBlocks("```\nsome code"))).toBe("some code");
  });

  it("does not throw on seeded random text from the marks' own alphabet", () => {
    let seed = 7;
    const next = () =>
      (seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31) / 2 ** 31;
    const alphabet = [
      "*",
      "_",
      "`",
      "[",
      "]",
      "(",
      ")",
      "|",
      "-",
      ":",
      "#",
      ">",
      "!",
      "\\",
      " ",
      "\n",
      "  ",
      "a",
      "1.",
      "- ",
      "https://e.org",
      "/x",
    ];
    for (let run = 0; run < 300; run++) {
      const source = Array.from(
        { length: 80 },
        () => alphabet[Math.floor(next() * alphabet.length)],
      ).join("");
      expect(() => parseMarkdown(source)).not.toThrow();
    }
  });
});

describe("what the tree may hold", () => {
  const ALLOWED_KEYS = new Set([
    "kind",
    "text",
    "children",
    "href",
    "external",
    "host",
    "level",
    "ordered",
    "start",
    "items",
    "content",
    "align",
    "header",
    "rows",
  ]);
  const KINDS = new Set([
    "text",
    "strong",
    "em",
    "code",
    "link",
    "break",
    "paragraph",
    "heading",
    "list",
    "table",
    "rule",
  ]);

  const HOSTILE_ANSWER = [
    "# <script>alert(1)</script>",
    "[click](javascript:alert(1)) [ok](/inspections?item=a) [site](https://example.org/p)",
    "| <b>x</b> | __proto__ |\n|:--|--:|\n| `<i>` | constructor |",
    '- <img src=x onerror=alert(1)>\n  - "><svg onload=alert(1)>',
    "```\n</pre><script>x</script>\n```",
    '**{"kind":"link","href":"x"}** *class="a"* ![x](y)',
    "| A |\n|:--<script>|\n| 1 |",
  ].join("\n\n");

  it("holds only the fixed keys, kinds, levels and alignments", () => {
    const tree = structuredClone(parseMarkdown(HOSTILE_ANSWER));
    const keys = new Set<string>();
    walk(tree, (node) => Object.keys(node).forEach((key) => keys.add(key)));
    expect([...keys].filter((key) => !ALLOWED_KEYS.has(key))).toEqual([]);
    walk(tree, (node) => {
      if ("kind" in node) expect(KINDS).toContain(node.kind);
      if ("level" in node) expect([3, 4]).toContain(node.level);
      if ("align" in node)
        (node.align as string[]).forEach((a) =>
          expect(["left", "center", "right"]).toContain(a),
        );
    });
  });

  it("reaches every block kind in the hostile answer, so the walk is not empty", () => {
    const kinds = new Set<string>();
    walk(parseMarkdown(HOSTILE_ANSWER), (node) => kinds.add(String(node.kind)));
    for (const kind of [
      "heading",
      "paragraph",
      "table",
      "list",
      "code",
      "link",
    ])
      expect(kinds).toContain(kind);
  });

  it("makes no table of an alignment row with a tag in it", () => {
    const kinds = new Set<string>();
    walk(parseMarkdown("| A |\n|:--<script>|\n| 1 |"), (n) =>
      kinds.add(String(n.kind)),
    );
    expect(kinds).not.toContain("table");
  });
});

describe("plainParagraphs", () => {
  it("splits on blank lines, keeps line breaks, and reads no marks or links", () => {
    const blocks = plainParagraphs(
      "**a** [x](/y)\nsecond\n\n\n# not a heading",
    );
    expect(blocks).toEqual([
      {
        kind: "paragraph",
        content: [
          { kind: "text", text: "**a** [x](/y)" },
          { kind: "break" },
          { kind: "text", text: "second" },
        ],
      },
      {
        kind: "paragraph",
        content: [{ kind: "text", text: "# not a heading" }],
      },
    ]);
  });

  it("cleans the text and gives nothing for blank input", () => {
    expect(blockChars(plainParagraphs("a\u0000\u202eb\r\nc"))).toBe("ab\nc");
    expect(plainParagraphs(" \n\n ")).toEqual([]);
  });
});
