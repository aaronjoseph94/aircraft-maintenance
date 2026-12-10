/**
 * Responsibility: Pins the Markdown parser an Ask AI answer passes through:
 *   block and inline shapes, the size limits at and just over each, input
 *   cleaning, linear cost on hostile text, malformed input, and the rules
 *   for what a link may point at.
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
  plainText,
  safeHref,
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
/** The words "w1", "w2x" of a text, in the order they appear. */
function wordsOf(text: string): string[] {
  return text.match(/w\d+x?/g) ?? [];
}

function blockChars(blocks: Block[]): string {
  return blocks.map(oneBlockChars).join("\n");
}

function oneBlockChars(block: Block): string {
  switch (block.kind) {
    case "paragraph":
    case "heading":
      return inlineChars(block.content);
    case "code":
    case "plain":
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

  // An empty heading would put an empty landmark in the reader's outline and
  // hide the "#" the model wrote.
  it.each([
    ["# ", "#"],
    ["#   ", "#"],
    ["### ", "###"],
    ["###### ", "######"],
  ])("shows a marker with no title, %j, as the text %j", (source, text) => {
    expect(blockOf(source, "paragraph").content).toEqual([
      { kind: "text", text },
    ]);
  });

  it("keeps a marker with no title in the paragraph it follows", () => {
    const blocks = parseBlocks("Status\n# \nnext");
    expect(blocks.map((block) => block.kind)).toEqual(["paragraph"]);
    expect(blockChars(blocks)).toBe("Status\n# \nnext");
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

  it.each([
    ["a threshold", "> 60 psi is abnormal"],
    ["two quoted lines", "> Check the logbook\n> twice"],
    ["no space after it", ">60 psi"],
    ["three spaces of indent", "   > note"],
    ["a comparison mid-line", "a > b and c >= d"],
  ])("keeps a leading > as text: %s", (_name, source) => {
    expect(parseBlocks(source).map((b) => b.kind)).toEqual(["paragraph"]);
    expect(blockChars(parseBlocks(source))).toBe(source.trimStart());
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

  it.each([
    ["bare backticks", "```\ncode\n```"],
    ["four backticks", "````\ncode\n````"],
    ["a language word", "```ts\ncode\n```"],
    ["a language word after a space", "``` ts\ncode\n```"],
    ["a language word with symbols", "```c++\ncode\n```"],
    ["trailing spaces after the language word", "```ts  \ncode\n```"],
    ["three spaces of indent", "   ```\ncode\n```"],
  ])("opens a fence on %s", (_name, source) => {
    expect(blockOf(source, "code").text).toBe("code");
  });

  it.each([
    ["backticks", "```\ncode\n```"],
    ["backticks and trailing spaces", "```\ncode\n```   "],
    ["backticks after three spaces of indent", "```\ncode\n   ```"],
    ["more backticks than the opening", "```\ncode\n`````"],
  ])("closes a fence on %s", (_name, source) => {
    expect(parseBlocks(`${source}\nafter`).map((b) => b.kind)).toEqual([
      "code",
      "paragraph",
    ]);
  });

  // Rule 11: a fence line may consume only the backticks and one language
  // word, so words written beside backticks are never swallowed.
  it.each([
    [
      "words after the backticks",
      "``` this aircraft is grounded\ncode",
      "``` this aircraft is grounded\ncode",
    ],
    [
      "a language word and a sentence",
      "```ts strict mode is on\ncode",
      "```ts strict mode is on\ncode",
    ],
    [
      "backticks around a word, whose inner pair is a code span",
      "```N123AB``` is grounded\nnext",
      "``N123AB`` is grounded\nnext",
    ],
    [
      "a word that is too long to be a language",
      `\`\`\`${"a".repeat(21)}\ncode`,
      `\`\`\`${"a".repeat(21)}\ncode`,
    ],
    [
      "a symbol that is not in a language name",
      "```<script>alert(1)</script>",
      "```<script>alert(1)</script>",
    ],
    ["four spaces of indent", "    ```\ncode", "```\ncode"],
  ])("keeps a line of %s as text, with its words", (_name, source, shown) => {
    const blocks = parseBlocks(source);
    expect(blocks.map((b) => b.kind)).toEqual(["paragraph"]);
    expect(blockChars(blocks)).toBe(shown);
  });

  it("keeps words after the closing backticks as a line of the code", () => {
    const block = blockOf("```\nx\n``` do not fly", "code");
    expect(block.text).toBe("x\n``` do not fly");
  });

  it("keeps closing-looking lines with words as code, and ends at the clean one", () => {
    const blocks = parseBlocks("```\na\n``` b\nc\n```\nafter");
    expect(blocks).toEqual([
      { kind: "code", text: "a\n``` b\nc" },
      { kind: "paragraph", content: [{ kind: "text", text: "after" }] },
    ]);
  });

  it("opens a fence on a later bare backtick line, after a line of text", () => {
    const blocks = parseBlocks("``` this aircraft is grounded\ncode\n```");
    expect(blocks).toMatchObject([{ kind: "paragraph" }, { text: "" }]);
    expect(blockChars(blocks.slice(0, 1))).toBe(
      "``` this aircraft is grounded\ncode",
    );
  });

  it("lets a fence line with words stay inside a paragraph, and a fence interrupt one", () => {
    expect(parseBlocks("Intro\n``` not a fence").map((b) => b.kind)).toEqual([
      "paragraph",
    ]);
    expect(parseBlocks("Intro\n```ts\ncode\n```").map((b) => b.kind)).toEqual([
      "paragraph",
      "code",
    ]);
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

  // Rule 11: the number the model wrote is the number the reader sees. The
  // browser counts on from the item before, so an item carries its own number
  // only where it breaks that count.
  it.each([
    [
      "one after another",
      "1. a\n2. b\n3. c",
      [undefined, undefined, undefined],
    ],
    [
      "from a later number",
      "3. a\n4. b\n5. c",
      [undefined, undefined, undefined],
    ],
    ["from zero", "0. a\n1. b", [undefined, undefined]],
    ["out of order", "3. foo\n7. bar\n2. baz", [undefined, 7, 2]],
    [
      "with a gap, then counting on",
      "5. a\n6. b\n9. c\n10. d",
      [undefined, undefined, 9, undefined],
    ],
    ["all the same number", "1. a\n1. b\n1. c", [undefined, 1, 1]],
    ["with a bracket marker", "2) a\n5) b", [undefined, 5]],
    [
      "of nine digits",
      "123456789. a\n123456790. b\n7. c",
      [undefined, undefined, 7],
    ],
  ])("keeps an ordered item's own number: %s", (_name, source, values) => {
    const list = blockOf(source, "list");
    expect(list.items.map((item) => item.value)).toEqual(values);
  });

  it("gives an item a number only where it differs, so a counted item has no value key", () => {
    const [first, second] = blockOf("1. a\n5. b", "list").items;
    expect("value" in first).toBe(false);
    expect(second.value).toBe(5);
  });

  it("keeps the numbers of a nested ordered list, and gives a bullet list none", () => {
    const outer = blockOf("1. a\n   4. x\n   2. y\n2. b", "list");
    const inner = outer.items[0].children[0];
    expect(inner).toMatchObject({ kind: "list", start: 4 });
    expect(inner.kind === "list" && inner.items.map((i) => i.value)).toEqual([
      undefined,
      2,
    ]);
    const bullets = blockOf("- a\n- b", "list");
    expect(bullets.items.map((item) => "value" in item)).toEqual([
      false,
      false,
    ]);
  });

  it("does not read ten digits as a list number", () => {
    expect(blockOf("1234567890. a", "paragraph").content).toEqual([
      { kind: "text", text: "1234567890. a" },
    ]);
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

  // Rule 11 covers order too: a line that follows an item's indented lines
  // used to join the item's own lines and so showed before them
  // ("- a\n  - b\nc" read a, c, b).
  it.each([
    ["a line after a nested item", "- a\n  - b\nc", ["list", "paragraph"]],
    ["a line after indented text", "- a\n  b\nc", ["list", "paragraph"]],
    [
      "two lines after a nested numbered item",
      "1. a\n   - b\nc\nd",
      ["list", "paragraph"],
    ],
    [
      "a line after a nested item of a nested item",
      "- a\n  - b\n    - c\nd",
      ["list", "paragraph"],
    ],
  ])(
    "ends the list at %s, so the text keeps its order",
    (_name, source, kinds) => {
      const blocks = parseBlocks(source);
      expect(blocks.map((block) => block.kind)).toEqual(kinds);
      expect(wordsOf(blockChars(blocks))).toEqual(wordsOf(source));
    },
  );

  it.each([
    ["a line before the nested item", "- a\nb\n  - c", 1],
    [
      "a line after the item's own nested text, in the nested item",
      "- a\n  - b\n  c",
      1,
    ],
    ["the next item after a nested one", "- a\n  - b\n- c", 2],
  ])("keeps one list for %s", (_name, source, items) => {
    const list = blockOf(source, "list");
    expect(list.items).toHaveLength(items);
    expect(wordsOf(blockChars([list]))).toEqual(wordsOf(source));
  });

  it("shows the words of seeded lists, nests and paragraphs in the order written", () => {
    let seed = 11;
    const next = () =>
      (seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31) / 2 ** 31;
    const shapes = [
      (n: number) => `- w${n}`,
      (n: number) => `  - w${n}`,
      (n: number) => `    - w${n}`,
      (n: number) => `1. w${n}`,
      (n: number) => `   2. w${n}`,
      (n: number) => `w${n}`,
      (n: number) => ` w${n}`,
      (n: number) => `  w${n}`,
      (n: number) => `    w${n}`,
      (n: number) => `## w${n}`,
      (n: number) => `w${n} w${n}x`,
      () => "",
      () => "---",
    ];
    for (let run = 0; run < 3000; run++) {
      const lines = Array.from({ length: 1 + Math.floor(next() * 9) }, (_, n) =>
        shapes[Math.floor(next() * shapes.length)](n),
      );
      const source = lines.join("\n");
      const shown = wordsOf(blockChars(parseBlocks(source)));
      expect(shown, JSON.stringify(source)).toEqual(wordsOf(source));
    }
  });

  // Characterizes current behaviour: a list marker is syntax and does not
  // show, so a sign before a number at the start of a line reads as a bullet
  // ("- 5 degrees" shows "5 degrees"). The Ask AI guide says so.
  it.each([
    ["- 5 degrees", "5 degrees"],
    ["+ 5 knots", "5 knots"],
    ["* 3 landings", "3 landings"],
  ])(
    "Characterizes current behaviour: %j shows %j after a bullet",
    (source, shown) => {
      const list = blockOf(source, "list");
      expect(list.ordered).toBe(false);
      expect(inlineChars(list.items[0].content)).toBe(shown);
    },
  );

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

  it.each([
    ["a header and separator", "| A | B |\n|---|---|"],
    ["an aligned separator", "| A |\n|:-:|"],
    ["a separator and a blank line after", "| A | B |\n|--:|:--|\n"],
  ])(
    "is plain text with every character kept when there is no row below the separator: %s",
    (_case, source) => {
      const blocks = parseBlocks(source);
      expect(blocks.map((b) => b.kind)).toEqual(["paragraph"]);
      expect(blockChars(blocks)).toBe(source.trimEnd());
    },
  );

  it("keeps the text before a table with no row, and a following table, apart", () => {
    const blocks = parseBlocks("Intro\n| A |\n|---|\n\n| B |\n|---|\n| 1 |");
    expect(blocks.map((b) => b.kind)).toEqual([
      "paragraph",
      "paragraph",
      "table",
    ]);
    expect(blockChars(blocks.slice(0, 2))).toBe("Intro\n| A |\n|---|");
  });

  it("pads a row that has fewer cells than the header", () => {
    const table = blockOf("| A | B |\n|---|---|\n| 1 |", "table");
    expect(table.rows.map((row) => row.map(inlineChars))).toEqual([["1", ""]]);
  });

  it.each([
    ["one extra cell", "| A | B |\n|---|---|\n| 1 | 2 | 3 |"],
    ["an extra cell in a later row", "| A |\n|---|\n| 1 |\n| 2 | 3 |"],
    ["an extra cell that is empty", "| A | B |\n|---|---|\n| 1 | 2 | |"],
    ["marks and an escaped pipe", "| A |\n|---|\n| **1** | \\| 2 | `3` |"],
  ])(
    "is plain text with every character kept when a row has more cells than the header: %s",
    (_case, source) => {
      const blocks = parseBlocks(source);
      expect(blocks.map((b) => b.kind)).toEqual(["paragraph"]);
      expect(blockChars(blocks)).toBe(source);
    },
  );

  it("keeps the text around a wide-row table in blocks of their own, and the next table formatted", () => {
    const source =
      "Intro\n| A |\n|---|\n| 1 | 2 |\nAfter\n\n| B |\n|---|\n| 3 |";
    const blocks = parseBlocks(source);
    expect(blocks.map((b) => b.kind)).toEqual([
      "paragraph",
      "paragraph",
      "paragraph",
      "table",
    ]);
    expect(blockChars(blocks.slice(0, 3))).toBe(
      "Intro\n| A |\n|---|\n| 1 | 2 |\nAfter",
    );
  });

  it("shows a table over a size limit as code even when a row is also too wide", () => {
    const nine = `|${"a|".repeat(9)}\n|${"-|".repeat(9)}\n|${"1|".repeat(10)}`;
    expect(blockOf(nine, "code").text).toBe(nine);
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
    "a **** b",
    "(****)",
    "****",
    "a ____ b",
  ])("leaves %j as text", (source) => {
    expect(parseInline(source)).toEqual([{ kind: "text", text: source }]);
  });

  it.each([
    ["a product", "2*3*4"],
    ["a double mark inside a word", "a**b**c"],
    ["a mark that closes inside a word", "*a*b"],
    ["a mark that opens against a word", "x*a* y"],
    ["accented letters", "\u00e9*x*\u00e9"],
    ["Cyrillic letters", "\u0430*\u0431*\u0432"],
    ["digits of another script", "\u0663*\u0664*\u0665"],
    ["a letter written with a combining mark", "e\u0301*x* y"],
    ["underscores inside a word", "snake_case_name"],
    ["a no-break space inside the opening mark", "a *\u00a0b* c"],
    ["a no-break space inside the closing mark", "a *b\u00a0* c"],
    ["an ideographic space inside the opening mark", "a **\u3000b** c"],
    ["an ideographic space inside the closing mark", "a *b\u3000* c"],
    ["an em space inside the closing mark", "a *b\u2003* c"],
    ["a byte order mark inside the opening mark", "a *\ufeffb* c"],
  ])("leaves %s as text, with every character", (_name, source) => {
    expect(parseInline(source)).toEqual([{ kind: "text", text: source }]);
  });

  it.each([
    ["between spaces", "a *word* b", "word"],
    ["after an opening bracket", "(*word*)", "word"],
    ["before a full stop", "*word*.", "word"],
    ["at the start of a line", "*word* here", "word"],
    ["as bold between spaces", "a **bold** b", "bold"],
    ["as bold before a colon", "**Note**: x", "Note"],
    ["after a dash", "\u2014**bold**", "bold"],
  ])("still reads emphasis %s", (_name, source, inner) => {
    const marked = parseInline(source).filter((n) => n.kind !== "text");
    expect(marked).toHaveLength(1);
    expect(marked[0]).toMatchObject({ children: [{ text: inner }] });
  });

  it("drops the backslash of an escape and shows the character", () => {
    expect(parseInline("\\*not em\\* \\# 3\\. ok")).toEqual([
      { kind: "text", text: "*not em* # 3. ok" },
    ]);
  });

  // Rule 11: an image is not shown, but nothing the model wrote is dropped, so
  // the whole source stays as text, the same way a refused link does.
  it.each([
    "![N101AB on the ramp](https://x.example/p.png)",
    "![N101AB](/inspections?item=a)",
    "![**alt**](javascript:x)",
    "![alt](a b)",
    "![](https://x.example/p.png)",
  ])(
    "shows the whole source of an image as text, with no mark in it: %s",
    (source) => {
      expect(parseInline(source)).toEqual([{ kind: "text", text: source }]);
    },
  );

  // Characterizes current behaviour: a backslash before a character the parser
  // reads as a mark is an escape and is not shown, so a Windows-style path
  // loses its backslash there ("C:\\_data" shows "C:_data"). A backslash before
  // any other character is kept. The Ask AI guide says so.
  it.each([
    ["C:\\_data\\.cfg", "C:_data.cfg"],
    ["a \\* b \\# c \\` d \\[e\\]", "a * b # c ` d [e]"],
    ["C:\\\\data", "C:\\data"],
    ["C:\\data \\n", "C:\\data \\n"],
  ])(
    "Characterizes current behaviour: a backslash before a mark is an escape, in %j",
    (source, shown) => {
      expect(parseInline(source)).toEqual([{ kind: "text", text: shown }]);
    },
  );

  it("reads a newline as a line break", () => {
    expect(parseInline("a\nb")).toEqual([
      { kind: "text", text: "a" },
      { kind: "break" },
      { kind: "text", text: "b" },
    ]);
  });
});

describe("limits: each is formatted at the limit and plain just over it", () => {
  it("answer length: 24,000 characters are formatted, 24,001 are plain text", () => {
    const atLimit = `**b** ${"x".repeat(23_994)}`;
    expect(atLimit).toHaveLength(24_000);
    expect(
      blockOf(atLimit, "paragraph", parseMarkdown).content[0],
    ).toMatchObject({
      kind: "strong",
    });
    const over = `${atLimit}x`;
    expect(parseMarkdown(over)).toEqual([{ kind: "plain", text: over }]);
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

  it("nodes: 3,000 blocks are formatted, 3,001 are plain text of the same characters", () => {
    const rules = (count: number) => Array(count).fill("---").join("\n");
    expect(parseMarkdown(rules(3000))).toHaveLength(3000);
    expect(parseMarkdown(rules(3001))).toEqual([
      { kind: "plain", text: rules(3001) },
    ]);
  });

  it("nodes: an empty list item costs one, so 2,999 items and their list are the limit", () => {
    const items = (count: number) => Array(count).fill("- ").join("\n");
    expect(blockOf(items(2999), "list", parseMarkdown).items).toHaveLength(
      2999,
    );
    const over = parseMarkdown(items(3000));
    expect(over.map((b) => b.kind)).not.toContain("list");
    expect(blockChars(over)).toBe(items(3000));
  });

  it("nodes: a list item costs one besides its words, so 1,499 items of one word are the limit", () => {
    const items = (count: number) => Array(count).fill("- a").join("\n");
    expect(blockOf(items(1499), "list", parseMarkdown).items).toHaveLength(
      1499,
    );
    expect(parseMarkdown(items(1500)).map((b) => b.kind)).not.toContain("list");
  });

  it("nodes: nested items count too, 2,996 under one item are the limit", () => {
    // The outer list, its item and word, the inner list: 4 nodes, then one per
    // inner item.
    const nested = (count: number) =>
      `- a\n${Array(count).fill("  - ").join("\n")}`;
    expect(parseMarkdown(nested(2996)).map((b) => b.kind)).toEqual(["list"]);
    expect(parseMarkdown(nested(2997)).map((b) => b.kind)).not.toContain(
      "list",
    );
  });

  it("nodes: inline nodes count, 1,500 code spans are the limit and 1,501 are over", () => {
    const spans = (count: number) => Array(count).fill("`a`").join(" ");
    const atLimit = blockOf(spans(1500), "paragraph", parseMarkdown).content;
    expect(atLimit.filter((n) => n.kind === "code")).toHaveLength(1500);
    expect(parseMarkdown(spans(1501))).toEqual([
      { kind: "plain", text: spans(1501) },
    ]);
  });

  it("nodes: a wide-row table's plain lines count, 3,000 are the limit and 3,001 are over", () => {
    // A heading is 2 nodes. This table shows as one paragraph: 1 block and 5
    // nodes (three lines, two breaks). 499 of them and 4 rules make 3,000.
    const wide = "| A |\n|---|\n| 1 | 2 |";
    const answer = (rules: number) =>
      ["# H", ...Array(499).fill(wide), ...Array(rules).fill("---")].join(
        "\n\n",
      );
    expect(parseMarkdown(answer(4))[0].kind).toBe("heading");
    expect(parseMarkdown(answer(5)).map((b) => b.kind)).toEqual(["plain"]);
  });

  it("nodes: table cells count, 24 one-column tables of 60 rows are the limit and 25 are over", () => {
    const table = ["| a |", "|---|", ...Array(60).fill("| a |")].join("\n");
    const tables = (count: number) => Array(count).fill(table).join("\n\n");
    expect(parseMarkdown(tables(24)).every((b) => b.kind === "table")).toBe(
      true,
    );
    expect(parseMarkdown(tables(25)).map((b) => b.kind)).toEqual(["plain"]);
  });

  it("the plain text is one block, however many lines or items made it too big", () => {
    for (const source of ["a\n".repeat(12_000), "- \n".repeat(8000)]) {
      expect(parseMarkdown(source)).toEqual([{ kind: "plain", text: source }]);
    }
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
    ["left-to-right mark", "\u200e"],
    ["right-to-left mark", "\u200f"],
    ["Arabic letter mark", "\u061c"],
  ])("removes %s before parsing", (_name, character) => {
    expect(blockChars(parseBlocks(`ab${character}cd`))).toBe("abcd");
    expect(blockChars(parseMarkdown(`ab${character}cd`))).toBe("abcd");
  });

  it("keeps the characters just outside the removed ranges", () => {
    // The neighbours of each removed range, so a range that grows is caught;
    // U+200D is a joiner, which stays outside a link label.
    const kept = " \u00a0\u2029\u202f\u2065\u206a\u061b\u061d\u200d\u2010";
    expect(blockChars(parseBlocks(`a${kept}b`))).toBe(`a${kept}b`);
  });

  it("removes a bidirectional override from a link label", () => {
    const link = blockOf("[go\u202etxet](/x)", "paragraph").content[0];
    expect(link).toMatchObject({
      kind: "link",
      children: [{ text: "gotxet" }],
    });
  });

  describe("zero-width characters", () => {
    const ZERO_WIDTH: [string, string][] = [
      ["zero width space", "\u200b"],
      ["zero width non-joiner", "\u200c"],
      ["zero width joiner", "\u200d"],
      ["word joiner", "\u2060"],
      ["byte order mark", "\ufeff"],
    ];

    it.each(ZERO_WIDTH)("removes a %s from a link label", (_name, mark) => {
      const [link] = linksIn(
        `[good${mark}.example${mark}](https://evil.example/)`,
      );
      expect(link).toMatchObject({ children: [{ text: "good.example" }] });
    });

    it.each(ZERO_WIDTH)("keeps a %s everywhere else", (_name, mark) => {
      const source = `a${mark}b`;
      expect(blockChars(parseBlocks(source))).toBe(source);
      expect(blockChars(parseBlocks(`# ${source}`))).toBe(source);
      expect(blockChars(parseBlocks(`- ${source}`))).toBe(source);
      expect(blockChars(parseBlocks(`| h |\n|---|\n| ${source} |`))).toBe(
        `h\n${source}`,
      );
      expect(blockChars(parseBlocks(`\`${source}\``))).toBe(source);
      expect(blockChars(parseBlocks(`**${source}**`))).toBe(source);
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
      "a fence line with a long run of spaces and then words",
      () => `\`\`\`${" ".repeat(SIZE - 12)}x y\nafter`,
    ],
    [
      "200,000 one-cell rows under a table head",
      () => `| A |\n|---|\n${repeated("|a\n")}`,
    ],
    ["a rule-like line that fails at the end", () => `${repeated("- ")}x`],
    [
      "one body row of 100,000 cells under a one-column head",
      () => `| A |\n|---|\n|${repeated("a|")}`,
    ],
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
    ["a link with no target", "[a]()", "[a]()"],
    ["a link split over two lines", "[a](x\ny)", "[a](x\ny)"],
    ["a label split over two lines", "[a\nb](x)x", "[a\nb](x)x"],
    ["an unterminated image", "![alt", "![alt"],
    ["an unterminated emphasis", "a **b and *c", "a **b and *c"],
    ["a lone strong mark", "**", "**"],
    [
      "a table row wider than its header",
      "| A | B |\n|---|---|\n| 1 | 2 | 3 |",
      "| A | B |\n|---|---|\n| 1 | 2 | 3 |",
    ],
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
    "value",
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
    "plain",
  ]);

  const HOSTILE_ANSWER = [
    "# <script>alert(1)</script>",
    "[click](javascript:alert(1)) [ok](/inspections?item=a) [site](https://example.org/p)",
    "| <b>x</b> | __proto__ |\n|:--|--:|\n| `<i>` | constructor |",
    '- <img src=x onerror=alert(1)>\n  - "><svg onload=alert(1)>',
    "9. one\n2. two\n3. three",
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
      for (const key of ["start", "value"])
        if (key in node) {
          expect(Number.isInteger(node[key])).toBe(true);
          expect(String(node[key])).toMatch(/^\d{1,9}$/);
        }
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

describe("plainText", () => {
  it("is one block of the whole cleaned text: blank lines, marks and links as written", () => {
    expect(
      plainText("**a** [x](/y)\nsecond\n\n\n# not a heading\n- item"),
    ).toEqual([
      {
        kind: "plain",
        text: "**a** [x](/y)\nsecond\n\n\n# not a heading\n- item",
      },
    ]);
  });

  it("cleans the text and gives nothing for blank input", () => {
    expect(plainText("a\u0000\u202eb\r\nc")).toEqual([
      { kind: "plain", text: "ab\nc" },
    ]);
    expect(plainText(" \n\n ")).toEqual([]);
    expect(plainText("")).toEqual([]);
  });
});

/** Every inline node of every block, links and marks included. */
function inlineNodesOf(blocks: Block[]): Inline[] {
  const found: Inline[] = [];
  walk(blocks, (node) => {
    if (
      typeof node.kind === "string" &&
      !("level" in node) &&
      !("ordered" in node)
    )
      found.push(node as Inline);
  });
  return found;
}

const linksIn = (source: string) =>
  inlineNodesOf(parseBlocks(source)).filter((node) => node.kind === "link");

describe("link targets (safeHref)", () => {
  const ALLOWED: [string, string, ReturnType<typeof safeHref>][] = [
    [
      "an in-app path with a query and a fragment",
      "/inspections?item=x#y",
      { href: "/inspections?item=x#y", external: false },
    ],
    [
      "an in-app path",
      "/manuals/abc",
      { href: "/manuals/abc", external: false },
    ],
    ["the root", "/", { href: "/", external: false }],
    [
      "every allowed route character",
      "/a-b_c.d~e/f?g=h&i=j%20k+l#m",
      { href: "/a-b_c.d~e/f?g=h&i=j%20k+l#m", external: false },
    ],
    [
      "dots that are not a .. segment",
      "/v1.2/b..c/..d/...",
      { href: "/v1.2/b..c/..d/...", external: false },
    ],
    [
      "a .. in the query, which is not a path segment",
      "/a?x=../b",
      { href: "/a?x=../b", external: false },
    ],
    ["one encoded slash", "/a%2Fb", { href: "/a%2Fb", external: false }],
    [
      "an https address with a query and a fragment",
      "https://example.org/a?b=c#d",
      {
        href: "https://example.org/a?b=c#d",
        external: true,
        host: "example.org",
      },
    ],
    [
      "an https address on a subdomain",
      "https://www.faa.gov/regulations",
      {
        href: "https://www.faa.gov/regulations",
        external: true,
        host: "www.faa.gov",
      },
    ],
    [
      "an https address with no path, which the browser writes with a slash",
      "https://example.org",
      { href: "https://example.org/", external: true, host: "example.org" },
    ],
    [
      "an upper-case host, written in lower case",
      "https://EXAMPLE.Org/Path",
      { href: "https://example.org/Path", external: true, host: "example.org" },
    ],
    [
      "an international name, shown in its ASCII form",
      "https://m\u00fcnchen.de/",
      {
        href: "https://xn--mnchen-3ya.de/",
        external: true,
        host: "xn--mnchen-3ya.de",
      },
    ],
    [
      "spaces around the address",
      "  https://example.org/a  ",
      { href: "https://example.org/a", external: true, host: "example.org" },
    ],
    [
      "a colon and an @ after the host",
      "https://example.org/a:b@c",
      {
        href: "https://example.org/a:b@c",
        external: true,
        host: "example.org",
      },
    ],
  ];

  it.each(ALLOWED)("allows %s", (_what, target, expected) => {
    expect(safeHref(target)).toEqual(expected);
  });

  const REFUSED: [string, string][] = [
    ["javascript:", "javascript:alert(1)"],
    ["javascript: in mixed case", "JavaScript:alert(1)"],
    ["javascript: in upper case", "JAVASCRIPT:alert(1)"],
    ["javascript: spelled with an entity", "jav&#x09;ascript:alert(1)"],
    ["data: html", "data:text/html,<b>x</b>"],
    ["data: image", "data:image/png;base64,AAAA"],
    ["vbscript:", "vbscript:msgbox(1)"],
    ["blob:", "blob:https://example.org/0000"],
    ["file:", "file:///etc/passwd"],
    ["ftp:", "ftp://example.org/x"],
    ["http:", "http://example.org"],
    ["mailto:", "mailto:a@example.org"],
    ["tel:", "tel:+15550100"],
    ["https in upper case", "HTTPS://example.org"],
    ["https in mixed case", "Https://example.org"],
    ["a protocol-relative address", "//evil.example"],
    ["a protocol-relative path", "//evil.example/a"],
    ["a UNC path", "\\\\evil.example"],
    ["a backslash path", "\\evil.example"],
    ["an empty target", ""],
    ["a bare word", "example"],
    ["a bare host", "example.org"],
    ["a www host without a scheme", "www.example.org"],
    ["a relative file path", "docs/wiki/Home.md"],
    ["https with nothing after it", "https://"],
    ["https to localhost", "https://localhost/"],
    ["https to an IPv4 address", "https://127.0.0.1/"],
    ["https to an IPv4 address written as one number", "https://2130706433/"],
    ["https to an IPv4 address written in hex", "https://0x7f.0.0.1/"],
    ["https to an IPv6 address", "https://[::1]/"],
    ["https with a user name", "https://user@example.org"],
    ["https with a user name and a password", "https://user:pw@example.org"],
    ["https with a port", "https://example.org:8443/"],
    ["https with the default port written out", "https://example.org:443/"],
    ["https with an empty port", "https://example.org:/"],
    [
      "https whose real host follows a backslash and @",
      "https://example.org\\@evil.example/",
    ],
    ["https with a host that ends in a dot", "https://example./"],
    ["https with a host that starts with a dot", "https://.example.org/"],
    ["https with an empty label in the host", "https://example..org/"],
    ["an in-app path with two slashes inside", "/a//b"],
    ["an in-app path of only slashes", "//"],
    [
      "an in-app path with a double slash in the query",
      "/a?next=//evil.example",
    ],
    ["an in-app path with .. as a segment", "/a/../b"],
    ["an in-app path that is only ..", "/.."],
    ["an in-app path that starts with ..", "/../a"],
    ["an in-app path that ends with ..", "/a/.."],
    ["an in-app path with %2e%2e", "/%2e%2e/a"],
    ["an in-app path with %2E%2E", "/%2E%2E/a"],
    ["an in-app path with %2e%2E", "/%2e%2E/a"],
    ["an in-app path with .%2E", "/.%2E/a"],
    ["an in-app path with %2e.", "/%2e./a"],
    ["an in-app path ending in %2E%2E", "/a/%2E%2E"],
    ["an in-app path with a backslash", "/a\\b"],
    ["an in-app path with %5C", "/a%5Cb"],
    ["an in-app path with %5c", "/a%5cb"],
    ["an in-app path with %2F%2F", "/a%2F%2Fb"],
    ["an in-app path with %2f%2f", "/a%2f%2fb"],
    ["an in-app path with %2F%2f", "/a%2F%2fb"],
    ["an in-app path whose second slash is %2F", "/%2Fevil.example"],
    ["an in-app path with %2F before a slash", "/a%2F/b"],
    ["an in-app path with an angle bracket", "/a<b"],
    ["an in-app path with a quote", '/a"b'],
    ["an in-app path with a colon", "/a:b"],
    ["an in-app path with a semicolon", "/a;b"],
    ["an in-app path with a non-ASCII letter", "/\u00e4"],
  ];

  // Targets with a space, a control or a bidirectional character: cleaning
  // removes the control and bidi characters, and a link takes only the first
  // word between the parentheses, so these are refused when checked as written.
  const REFUSED_AS_WRITTEN: [string, string][] = [
    ["javascript: with a tab inside", "java\tscript:alert(1)"],
    ["javascript: with a newline inside", "java\nscript:alert(1)"],
    ["javascript: with a space inside", "java script:alert(1)"],
    ["javascript: with a space before the colon", "javascript :alert(1)"],
    ["javascript: after a space", " javascript:alert(1)"],
    ["https with a newline inside the scheme", "ht\ntps://example.org"],
    ["https with a tab inside the scheme", "ht\ttps://example.org"],
    ["https with a space in the host", "https://exa mple.org"],
    ["https with a space in the path", "https://example.org/a b"],
    [
      "https with a bidirectional override in the path",
      "https://example.org/\u202efdp.exe",
    ],
    [
      "https with a control character in the path",
      "https://example.org/\u0001",
    ],
    ["an in-app path with a space", "/a b"],
    ["an in-app path with a tab", "/a\tb"],
    ["an in-app path with a newline", "/a\nb"],
    ["an in-app path with a bidirectional override", "/a\u202eb"],
    ["a blank target", "   "],
  ];

  it("has at least thirty refused targets", () => {
    expect(REFUSED.length).toBeGreaterThanOrEqual(30);
  });

  it.each([...REFUSED, ...REFUSED_AS_WRITTEN])(
    "refuses %s",
    (_what, target) => {
      expect(safeHref(target)).toBeNull();
    },
  );

  // Rule 11: a refused link is not a link, and none of its characters go.
  it.each(REFUSED)(
    "shows a link to %s as the whole text, with no link",
    (_what, target) => {
      const source = `[label](${target})`;
      expect(linksIn(source)).toEqual([]);
      expect(blockChars(parseBlocks(source))).toBe(source);
    },
  );

  it.each([
    ["an http address", "see [the manual](http://example.org/manual.pdf) now"],
    ["a mailto address", "[mail us](mailto:ops@example.org)"],
    ["a regulation citation", "see 91.409[a](1) now"],
    ["a protocol-relative address", "[click](//evil.example)"],
    ["an address with a user name", "[click](https://user:pw@example.org)"],
    ["a path with a dot-dot segment", "[click](/a/../b)"],
    ["a script address", "[click](javascript:alert(1))"],
  ])("shows %s as written", (_what, source) => {
    expect(linksIn(source)).toEqual([]);
    expect(blockChars(parseBlocks(source))).toBe(source);
  });

  it.each([
    ["a parenthesis", "[x](https://en.wikipedia.org/wiki/A_(b))"],
    ["a space and more words", "[x](/a and more words)"],
    ["a title", '[a](/x "the title")'],
    ["a title in single quotes", "[a](https://example.org/x 'the title')"],
    ["a scheme split by a space", "[click](java script:alert(1)"],
    ["a space before the colon", "[click](javascript :alert(1)"],
  ])(
    "makes no link of a target that is not one safe word: %s",
    (_what, source) => {
      expect(linksIn(source)).toEqual([]);
      expect(blockChars(parseBlocks(source))).toBe(source);
    },
  );

  it("Characterizes current behaviour: a link ends at the first closing parenthesis, and the next one is text", () => {
    expect(blockChars(parseBlocks("[x](/a) b)"))).toBe("x b)");
    expect(linksIn("[x](/a) b)")).toMatchObject([{ href: "/a" }]);
  });

  it("shows the marks of a refused link's label as written, not as marks", () => {
    const source = "[**bold** text](javascript:x)";
    expect(blockOf(source, "paragraph").content).toEqual([
      { kind: "text", text: source },
    ]);
  });

  it("keeps the text after a refused link, and a link that follows it", () => {
    const blocks = parseBlocks("[a](http://x.example) then [b](/y)!");
    expect(blockChars(blocks)).toBe("[a](http://x.example) then b!");
    expect(linksIn("[a](http://x.example) then [b](/y)!")).toMatchObject([
      { href: "/y" },
    ]);
  });

  it("still reads a target with spaces around it as one word", () => {
    expect(linksIn("[a](  /x  )")).toMatchObject([{ href: "/x" }]);
  });

  it("allows an in-app path of 2,000 characters and refuses 2,001", () => {
    expect(safeHref(`/${"a".repeat(1999)}`)).not.toBeNull();
    expect(safeHref(`/${"a".repeat(2000)}`)).toBeNull();
  });

  it("allows an https address of 2,000 characters and refuses 2,001", () => {
    const base = "https://example.org/";
    expect(safeHref(base + "a".repeat(1980))).not.toBeNull();
    expect(safeHref(base + "a".repeat(1981))).toBeNull();
  });

  it("counts the length after spaces around the target are trimmed", () => {
    expect(safeHref(`  /${"a".repeat(1999)}  `)).not.toBeNull();
  });
});

describe("links in a paragraph", () => {
  it("reads an in-app link and an https link, with the host of the second", () => {
    const text =
      "Open [Inspections](/inspections?item=abc) or [FAA](https://www.faa.gov/x).";
    expect(linksIn(text)).toEqual([
      {
        kind: "link",
        href: "/inspections?item=abc",
        external: false,
        children: [{ kind: "text", text: "Inspections" }],
      },
      {
        kind: "link",
        href: "https://www.faa.gov/x",
        external: true,
        host: "www.faa.gov",
        children: [{ kind: "text", text: "FAA" }],
      },
    ]);
  });

  it("keeps marks in a link label", () => {
    expect(linksIn("[**bold** and `code`](/x)")).toMatchObject([
      { children: [{ kind: "strong" }, { text: " and " }, { kind: "code" }] },
    ]);
  });

  it("keeps a link inside emphasis", () => {
    const [strong] = blockOf("**see [a](/x)**", "paragraph").content;
    expect(strong).toMatchObject({
      kind: "strong",
      children: [{ text: "see " }, { kind: "link" }],
    });
  });

  // A safe target must not turn the "[alt](target)" inside an image into a
  // link with a stray "!" in front of it.
  it.each([
    "![N101AB](javascript:x)",
    "![N101AB](https://x.example/p.png)",
    "![N101AB](/inspections?item=a)",
  ])("shows an image's whole source and makes no link of it: %s", (source) => {
    expect(linksIn(source)).toEqual([]);
    expect(blockChars(parseBlocks(source))).toBe(source);
  });

  it("keeps a link whose label and target fill 2,100 characters, and not one more", () => {
    const target = `/${"a".repeat(1999)}`;
    const atLimit = `[${"l".repeat(96)}](${target})`;
    expect(atLimit).toHaveLength(2100);
    expect(linksIn(atLimit)).toHaveLength(1);
    const over = `[${"l".repeat(97)}](${target})`;
    expect(over).toHaveLength(2101);
    expect(linksIn(over)).toEqual([]);
    expect(blockChars(parseBlocks(over))).toBe(over);
  });

  it.each([
    ["a newline in the target", "[a](/x\n)"],
    ["a newline in the label", "[a\nb](/x)"],
    ["no closing parenthesis", "[a](/x"],
    ["no target part", "[a]"],
  ])("makes no link with %s", (_what, source) => {
    expect(linksIn(source)).toEqual([]);
    expect(blockChars(parseBlocks(source))).toBe(source);
  });

  it("reads raw HTML in a label as literal text", () => {
    expect(blockChars(parseBlocks("[<u>go</u>](/inspections)"))).toBe(
      "<u>go</u>",
    );
  });
});

describe("which brackets make a link", () => {
  // A label holds no "[": a "[" whose label would hold another one is plain
  // text, and the scan goes on from the next character. So an image inside a
  // label never hands its own address to the link around it.
  it.each([
    "[![a](https://evil.example/x.png)](https://good.example)",
    "[![a](/b)](/c)",
    "[x ![a](/b)](/c)",
    "[![a](b)](c)",
    "[[a](b)](c)",
    "[a[b](c)",
    "[a](b)](/c)",
    "[a][](/b)",
  ])(
    "makes no link where a bracket or an image sits in the label: %s",
    (source) => {
      expect(linksIn(source)).toEqual([]);
      expect(blockChars(parseBlocks(source))).toBe(source);
    },
  );

  it.each([
    ["a link inside a label", "[[a](/b)](/c)", ["/b"], "[a](/c)"],
    ["a link after a stray bracket", "[a[b](/c)", ["/c"], "[ab"],
    [
      "a link after a bracketed number",
      "Reading [1] was high, see [the log](/flights)",
      ["/flights"],
      "Reading [1] was high, see the log",
    ],
    [
      "a link after two brackets",
      "[1] and [2](/flights)",
      ["/flights"],
      "[1] and 2",
    ],
    ["text after a link", "[a](/b)](/c)", ["/b"], "a](/c)"],
  ])("still links the nearest label: %s", (_name, source, hrefs, shown) => {
    expect(linksIn(source).map((node) => "href" in node && node.href)).toEqual(
      hrefs,
    );
    expect(blockChars(parseBlocks(source))).toBe(shown);
  });

  // Characterizes current behaviour: an escaped bracket counts too, so a label
  // that needs one is shown as text, with the backslashes read as escapes.
  it("makes no link of a label with an escaped bracket", () => {
    expect(linksIn("[a\\[b](/c)")).toEqual([]);
    expect(blockChars(parseBlocks("[a\\[b](/c)"))).toBe("[a[b](/c)");
  });

  // An empty label would be an invisible link that takes a Tab stop and has no
  // name, and every character of its source would be gone.
  it.each([
    ["nothing", "[](/planning)"],
    ["a space", "[ ](/planning)"],
    ["a no-break space", "[\u00a0](/planning)"],
    ["a zero-width space", "[\u200b](/planning)"],
    [
      "only zero-width characters",
      "[\u200b\u200d\u2060\ufeff](https://example.org/p)",
    ],
    ["an outside address", "[](https://example.org/p)"],
  ])("shows a link with %s as its label as text", (_name, source) => {
    expect(linksIn(source)).toEqual([]);
    expect(blockChars(parseBlocks(source))).toBe(source);
  });

  // Each of these draws nothing, so a label of only them is as unnamed as an
  // empty one: in a browser a 0 px or blank anchor that takes a Tab stop.
  it.each(
    [
      0x00ad, 0x034f, 0x0301, 0x115f, 0x1160, 0x180e, 0x2061, 0x2062, 0x2063,
      0x2064, 0x2800, 0x3164, 0xfe0f, 0xffa0, 0xe0020,
    ].map((code) => [code.toString(16).toUpperCase(), code] as const),
  )("shows a link whose label is only U+%s as text", (_hex, code) => {
    const source = `[${String.fromCodePoint(code)}](/planning)`;
    expect(linksIn(source)).toEqual([]);
    expect(blockChars(parseBlocks(source))).toBe(source);
  });

  it.each([
    ["a code span of one space", "` `"],
    ["a code span of several spaces", "`   `"],
    ["a code span of a soft hyphen", "`\u00ad`"],
    ["invisible characters around a code span of a space", "\u00ad` `\u2800"],
    ["several kinds of invisible character", "\u00ad \u2800\u3164\u0301"],
  ])("shows a link whose label is %s as text", (_name, label) => {
    const source = `[${label}](/planning)`;
    expect(linksIn(source)).toEqual([]);
    expect(blockChars(parseBlocks(source))).toBe(source);
  });

  it("shows an outside link with an invisible label as text", () => {
    const source = "[\u00ad](https://example.org/p)";
    expect(linksIn(source)).toEqual([]);
    expect(blockChars(parseBlocks(source))).toBe(source);
  });

  it.each([
    ["letters", "Planning"],
    ["a digit", "7"],
    ["an emoji", "\u{1f680}"],
    ["an emoji made with a joiner", "\u{1f469}\u200d\u{1f4bb}"],
    ["a flag", "\u{1f1fa}\u{1f1f8}"],
    ["CJK characters", "\u8a08\u753b"],
    ["a Hangul syllable", "\ud55c"],
    ["a Hangul vowel", "\u1161"],
    ["an Arabic letter", "\u0645"],
    ["a single star", "*"],
    ["two stars", "**"],
    ["a dash", "-"],
    ["a currency sign", "$"],
    ["a braille dot", "\u2801"],
    ["a letter and a combining mark", "e\u0301"],
    ["a combining mark and a letter", "\u0301a"],
    ["a soft hyphen inside a word", "Plan\u00adning"],
    ["a code span", "`x`"],
  ])("keeps a link whose label is %s", (_name, label) => {
    expect(linksIn(`[${label}](/planning)`)).toHaveLength(1);
  });

  it("does not count the nodes of a dropped label against the answer", () => {
    const source = "[\u00ad](/x)".repeat(3_400);
    expect(parseMarkdown(source).map((block) => block.kind)).toEqual([
      "paragraph",
    ]);
  });
});
