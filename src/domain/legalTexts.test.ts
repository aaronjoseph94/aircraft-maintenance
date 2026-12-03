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
  characterCount,
  hiddenCharacterLines,
  LEGAL_REFUSALS,
  LEGAL_TEXT_MAX,
  legalOf,
  legalStampsFrom,
  parseLegalText,
  publishLegalInput,
  unfilledPlaceholders,
  withoutHiddenCharacters,
} from "./legalTexts";
import { Rejection } from "./rejection";
import type { SettingVersion } from "./settingVersions";

// Every character the rule refuses, one of each kind: the embedding,
// override and isolate controls; the direction marks; zero-width characters
// and the byte-order mark; the line and paragraph separators; C0 and C1
// controls and DEL (tab, line feed and a CR before a line feed are line
// breaks); and lone surrogates.
const HIDDEN = [
  "\u202A",
  "\u202B",
  "\u202C",
  "\u202D",
  "\u202E",
  "\u2066",
  "\u2067",
  "\u2068",
  "\u2069",
  "\u200E",
  "\u200F",
  "\u061C",
  "\u200B",
  "\u2060",
  "\uFEFF",
  "\u2028",
  "\u2029",
  "\u0000",
  "\u0008",
  "\u000B",
  "\u001F",
  "\u007F",
  "\u0085",
  "\r",
  // Low before high, so even side by side they never make a pair.
  "\uDC00",
  "\uD800",
];
const EMOJI = "\u{1F600}";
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

describe("hidden characters", () => {
  it("finds the lines that hold any of them, counting from 1", () => {
    const text = HIDDEN.map((c) => `line ${c}x`).join("\n");
    expect(hiddenCharacterLines(`ok\r\n${text}`)).toEqual(
      HIDDEN.map((_, n) => n + 2),
    );
  });

  // ZWNJ and ZWJ spell Persian, Indic and other scripts and join emoji
  // sequences, and reorder nothing.
  it("leaves tab, line breaks, emoji, joiners and visible spaces alone", () => {
    const visible = `a\tb\r\nc\nd \u00A0 \u202F \u200A \u2065 \u206A ${EMOJI} \u00E9 \u0645\u06CC\u200C\u062E\u0648\u0627\u0647\u0645 \u0915\u094D\u200D\u0937 \u{1F468}\u200D\u{1F4BB}`;
    expect(hiddenCharacterLines(visible)).toEqual([]);
    expect(withoutHiddenCharacters(visible)).toBe(visible);
  });

  it("removes every one of them and nothing else", () => {
    expect(withoutHiddenCharacters(`a${HIDDEN.join("")}b\n`)).toBe("ab\n");
  });
});

it("counts characters as code points, so an emoji is one", () => {
  expect(characterCount(`a${EMOJI}b`)).toBe(3);
  expect(characterCount("\uD800")).toBe(1);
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
      refusal({ text: `Our notice.\nSee https://x.example/${RLO}fdp\n\u200F` }),
    ).toBe("Remove the hidden or control characters on lines 2, 3.");
    expect(LEGAL_REFUSALS.hidden([7])).toBe(
      "Remove the hidden or control characters on line 7.",
    );
    expect(refusal({ reason: `Fixed\u200B` })).toBe(
      "Remove the hidden or control characters from what changed.",
    );
    // trim() drops a trailing U+FEFF; the reason is checked as typed, as the
    // text is and as the editor shows it.
    expect(refusal({ reason: `Fixed\uFEFF` })).toBe(
      LEGAL_REFUSALS.hiddenReason,
    );
    const current = { version: 3, text: "Our notice." };
    expect(refusal({}, current as never)).toBe(
      "Nothing changed since version 3.",
    );
  });

  it("numbers the lines as typed, before the text is trimmed", () => {
    expect(refusal({ text: `\n\n\nfirst\nsecond ${RLO}` })).toBe(
      LEGAL_REFUSALS.hidden([5]),
    );
  });

  it("limits the text and reason in characters, an emoji counting as one", () => {
    const emoji = {
      ...input,
      text: EMOJI.repeat(LEGAL_TEXT_MAX),
      reason: EMOJI.repeat(500),
    };
    expect(checkPublication(emoji, null).text).toBe(
      EMOJI.repeat(LEGAL_TEXT_MAX),
    );
    expect(refusal({ text: EMOJI.repeat(LEGAL_TEXT_MAX + 1) })).toBe(
      LEGAL_REFUSALS.tooLong,
    );
    expect(refusal({ reason: EMOJI.repeat(501) })).toBe(LEGAL_REFUSALS.reason);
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
