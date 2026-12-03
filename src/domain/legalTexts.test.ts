/**
 * Responsibility: Pins the legal text rules: the plain-text format and its
 *   safe links, the placeholder finder, the publish refusals in their order,
 *   and the profile's version-and-date stamps and their reader.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/domain/legalTexts.ts, ./rejection, ./settingVersions.
 */
import { describe, expect, it } from "vitest";
import {
  checkPublication,
  hiddenDirectionLines,
  LEGAL_REFUSALS,
  LEGAL_TEXT_MAX,
  legalOf,
  legalStampsFrom,
  parseLegalText,
  publishLegalInput,
  unfilledPlaceholders,
  withoutHiddenDirection,
} from "./legalTexts";
import { Rejection } from "./rejection";
import type { SettingVersion } from "./settingVersions";

// Every embedding, override and isolate control: U+202A-U+202E and
// U+2066-U+2069.
const DIRECTION_CONTROLS = [
  "\u202A",
  "\u202B",
  "\u202C",
  "\u202D",
  "\u202E",
  "\u2066",
  "\u2067",
  "\u2068",
  "\u2069",
];
const RLO = "\u202E";

function row(version: number, payload: string): SettingVersion {
  return { version, savedAt: version * 10, savedBy: "user-sentinel", payload };
}

describe("parseLegalText", () => {
  it("keeps javascript: links, HTML and Markdown it does not know as plain text", () => {
    const text = "[x](javascript:alert(1)) <script>bad</script> **b** ### h";
    expect(parseLegalText(text)).toEqual([
      { type: "paragraph", parts: [{ type: "text", text }] },
    ]);
  });

  it("links only bare https: and mailto: addresses, without trailing punctuation", () => {
    const text =
      "See https://skyline.example/privacy. Write to mailto:dpo@skyline.example, not http://plain.example or ftp://x.example";
    expect(parseLegalText(text)).toEqual([
      {
        type: "paragraph",
        parts: [
          { type: "text", text: "See " },
          {
            type: "link",
            href: "https://skyline.example/privacy",
            text: "https://skyline.example/privacy",
          },
          { type: "text", text: ". Write to " },
          {
            type: "link",
            href: "mailto:dpo@skyline.example",
            text: "mailto:dpo@skyline.example",
          },
          {
            type: "text",
            text: ", not http://plain.example or ftp://x.example",
          },
        ],
      },
    ]);
  });

  it("keeps a scheme with no address after it as text", () => {
    expect(parseLegalText("https:// and mailto:")).toEqual([
      {
        type: "paragraph",
        parts: [{ type: "text", text: "https:// and mailto:" }],
      },
    ]);
  });

  it("reads # and ## headings, blank-line paragraphs and - bullets", () => {
    const text = [
      "# Privacy notice",
      "## Who we are",
      "Skyline Aviation",
      "  1 Hangar Way  ",
      "",
      "- Your account",
      "- Records at https://a.example",
      "After the list",
      "#No space",
    ].join("\r\n");
    expect(parseLegalText(text)).toEqual([
      { type: "heading", level: 1, text: "Privacy notice" },
      { type: "heading", level: 2, text: "Who we are" },
      {
        type: "paragraph",
        parts: [{ type: "text", text: "Skyline Aviation\n1 Hangar Way" }],
      },
      {
        type: "bullets",
        items: [
          [{ type: "text", text: "Your account" }],
          [
            { type: "text", text: "Records at " },
            {
              type: "link",
              href: "https://a.example",
              text: "https://a.example",
            },
          ],
        ],
      },
      {
        type: "paragraph",
        parts: [{ type: "text", text: "After the list\n#No space" }],
      },
    ]);
  });

  it("drops hidden reading-direction controls, so a link shows the address it opens", () => {
    const text = `Write to https://skyline.example/${RLO}fdp.exe now`;
    expect(parseLegalText(text)).toEqual([
      {
        type: "paragraph",
        parts: [
          { type: "text", text: "Write to " },
          {
            type: "link",
            href: "https://skyline.example/fdp.exe",
            text: "https://skyline.example/fdp.exe",
          },
          { type: "text", text: " now" },
        ],
      },
    ]);
  });

  it("returns no blocks for blank text", () => {
    expect(parseLegalText(" \n\n ")).toEqual([]);
  });
});

it("finds each unfilled [[placeholder]] once, in order", () => {
  expect(
    unfilledPlaceholders("[[b]] text [[a]] [[b]] [[]] [x] [[c\nd]]"),
  ).toEqual(["[[b]]", "[[a]]", "[[c\nd]]"]);
  expect(unfilledPlaceholders("No placeholders.")).toEqual([]);
});

describe("hidden reading-direction controls", () => {
  it("finds the lines that hold any of them, counting from 1", () => {
    const text = DIRECTION_CONTROLS.map((c) => `line ${c}`).join("\n");
    expect(hiddenDirectionLines(`ok\r\n${text}`)).toEqual([
      2, 3, 4, 5, 6, 7, 8, 9, 10,
    ]);
  });

  it("leaves the characters on either side of each range alone", () => {
    const neighbours = "\u2029 \u202F \u2065 \u206A \u200F";
    expect(hiddenDirectionLines(neighbours)).toEqual([]);
    expect(withoutHiddenDirection(neighbours)).toBe(neighbours);
  });

  it("removes every one of them and nothing else", () => {
    expect(withoutHiddenDirection(`a${DIRECTION_CONTROLS.join("")}b\n`)).toBe(
      "ab\n",
    );
  });
});

describe("checkPublication", () => {
  const input = publishLegalInput.parse({
    kind: "privacyNotice",
    text: "  Our notice.\n",
    reason: " First version ",
    version: 0,
  });

  function refusal(change: object, current = null as never): string {
    try {
      checkPublication({ ...input, ...change }, current);
    } catch (error) {
      expect(error).toBeInstanceOf(Rejection);
      return (error as Rejection).message;
    }
    throw new Error("Expected a refusal");
  }

  it("keeps the trimmed text and reason", () => {
    expect(checkPublication(input, null)).toEqual({
      text: "Our notice.",
      reason: "First version",
    });
  });

  it("refuses with each message, in this order", () => {
    expect(refusal({ text: " \n", reason: "" })).toBe(LEGAL_REFUSALS.empty);
    expect(LEGAL_REFUSALS.empty).toBe("Enter the text before publishing.");
    expect(refusal({ text: "x".repeat(LEGAL_TEXT_MAX + 1), reason: "" })).toBe(
      "The text is longer than 40,000 characters.",
    );
    expect(refusal({ reason: " " })).toBe(
      "Say what changed, in up to 500 characters.",
    );
    expect(refusal({ reason: "x".repeat(501), text: "[[a]]" })).toBe(
      LEGAL_REFUSALS.reason,
    );
    expect(refusal({ text: "Hi [[contact email]] [[website]]" })).toBe(
      "Fill in or delete these before publishing: [[contact email]], [[website]].",
    );
    expect(refusal({ text: `[[a]]\nSee https://x.example/${RLO}` })).toBe(
      "Fill in or delete these before publishing: [[a]].",
    );
    expect(
      refusal({ text: `Our notice.\nSee https://x.example/${RLO}fdp\n\u2066` }),
    ).toBe(
      "Remove the hidden characters that change the reading direction, on lines 2, 3.",
    );
    expect(LEGAL_REFUSALS.direction([7])).toBe(
      "Remove the hidden characters that change the reading direction, on line 7.",
    );
    const current = { version: 3, text: "Our notice." };
    expect(refusal({}, current as never)).toBe(
      "Nothing changed since version 3.",
    );
  });

  it("accepts exactly the longest text and reason", () => {
    const longest = {
      ...input,
      text: "x".repeat(LEGAL_TEXT_MAX),
      reason: "y".repeat(500),
    };
    expect(checkPublication(longest, null).text).toHaveLength(LEGAL_TEXT_MAX);
  });

  it("publishes a changed text over the current one", () => {
    const current = { version: 1, text: "Old notice." };
    expect(checkPublication(input, current).text).toBe("Our notice.");
  });
});

it("refuses an unknown kind or a fractional version in the input shape", () => {
  const base = { kind: "privacyNotice", text: "t", reason: "r", version: 0 };
  expect(publishLegalInput.safeParse(base).success).toBe(true);
  expect(publishLegalInput.safeParse({ ...base, kind: "x" }).success).toBe(
    false,
  );
  expect(publishLegalInput.safeParse({ ...base, version: 1.5 }).success).toBe(
    false,
  );
  expect(publishLegalInput.safeParse({ ...base, version: -1 }).success).toBe(
    false,
  );
});

describe("legalStampsFrom", () => {
  it("stamps each published text with its version and date, never the text", () => {
    const payload = JSON.stringify({ text: "TEXT-SENTINEL" });
    const stamps = legalStampsFrom({
      privacyNotice: [row(2, payload), row(1, payload)],
    });
    expect(stamps).toEqual({
      privacyNotice: { version: 2, savedAt: 20 },
      termsOfUse: null,
    });
    expect(JSON.stringify(stamps)).not.toContain("TEXT-SENTINEL");
    expect(JSON.stringify(stamps)).not.toContain("user-sentinel");
  });

  it("stamps nothing for a newest version that cannot be read", () => {
    for (const payload of ["{", JSON.stringify({ body: "x" })])
      expect(legalStampsFrom({ termsOfUse: [row(1, payload)] })).toEqual({
        privacyNotice: null,
        termsOfUse: null,
      });
  });
});

describe("legalOf", () => {
  const stamps = {
    privacyNotice: { version: 2, savedAt: 20 },
    termsOfUse: null,
  };

  it("reads the cached stamps", () => {
    expect(legalOf({ installProfile: { legal: stamps } })).toEqual(stamps);
  });

  it("cannot tell from a copy without the field or one that no longer fits", () => {
    expect(legalOf({})).toBeUndefined();
    expect(legalOf({ installProfile: {} })).toBeUndefined();
    const misfit = { ...stamps, termsOfUse: { version: 0, savedAt: 1 } };
    expect(legalOf({ installProfile: { legal: misfit } })).toBeUndefined();
  });
});
