/**
 * Responsibility: Pins what the Ask AI settings form decides before it
 *   sends: the cap and price limits with the domain's words, a typed number
 *   read as plain decimals only, what choosing a provider or model brings
 *   with it, when a change leaves the saved key unusable, when the form
 *   holds any change at all, the status pill and month line, and that a key is checked, trimmed, sent
 *   once and never quoted back.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/assistantSettingsForm.ts,
 *   src/domain/assistantProviders.ts, src/domain/assistantSettings.ts,
 *   convex/values.
 */
import { ConvexError } from "convex/values";
import { describe, expect, it, vi } from "vitest";
import {
  ASSISTANT_PROVIDERS,
  defaultAssistantModel,
} from "../domain/assistantProviders";
import {
  ASSISTANT_BASE_URL_MESSAGE,
  DEFAULT_ASSISTANT_SETTINGS,
  type AssistantSettings,
  type AssistantStatus,
} from "../domain/assistantSettings";
import {
  KEY_FAILED,
  NEAR_CAP_NOTICE,
  assistantPill,
  checkSettings,
  chooseModel,
  chooseProvider,
  isDirty,
  leavesKeyUnusable,
  monthLine,
  numbersOf,
  submitKey,
  type Entries,
  type NumberDraft,
} from "./assistantSettingsForm";

const CAP_MESSAGE = "Enter a monthly cap from $0 to $200.";
const PRICE_MESSAGE =
  "Enter a price per million tokens above $0 and at most $1000.";
const KEY_MESSAGE =
  "Enter the provider's API key: 16 to 512 letters, digits or symbols, without spaces.";
// Built at run time so no literal looks like a credential to a secret scanner.
const KEY = "placeholder-key-" + "0123456789";
const SAVED = DEFAULT_ASSISTANT_SETTINGS;

const check = (numbers: Partial<NumberDraft>, fields = SAVED) =>
  checkSettings(fields, { ...numbersOf(fields), ...numbers });
const refusal = (result: ReturnType<typeof check>) =>
  result.ok ? "accepted" : result.message;

describe("checkSettings", () => {
  it("accepts the saved settings as they are", () => {
    expect(check({})).toEqual({ ok: true, settings: SAVED });
  });

  it("refuses a cap over $200 and allows $200 and $0", () => {
    expect(refusal(check({ monthlyCapUsd: "201" }))).toBe(CAP_MESSAGE);
    expect(check({ monthlyCapUsd: "200" }).ok).toBe(true);
    expect(check({ monthlyCapUsd: "0" }).ok).toBe(true);
  });

  it("refuses a price of $0 or over $1000 and allows $1000", () => {
    expect(refusal(check({ inputUsdPerMillion: "0" }))).toBe(PRICE_MESSAGE);
    expect(refusal(check({ outputUsdPerMillion: "1001" }))).toBe(PRICE_MESSAGE);
    expect(check({ outputUsdPerMillion: "1000" }).ok).toBe(true);
  });

  it("reads only plain decimals: blank, comma and exponent are refused", () => {
    for (const typed of ["", "  ", "12,5", "1e2", "0x10", "-5", "abc"])
      expect([typed, refusal(check({ monthlyCapUsd: typed }))]).toEqual([
        typed,
        CAP_MESSAGE,
      ]);
    expect(check({ monthlyCapUsd: " 12.5 " }).ok).toBe(true);
    expect(check({ monthlyCapUsd: ".5" }).ok).toBe(true);
  });

  it("names each field's problem once, one per line", () => {
    const message = refusal(
      check({ monthlyCapUsd: "201", inputUsdPerMillion: "0" }),
    );
    expect(message).toBe(`${CAP_MESSAGE}\n${PRICE_MESSAGE}`);
  });

  it("asks for a public https address only for Other", () => {
    const other: AssistantSettings = {
      ...SAVED,
      provider: "other",
      model: "any-model",
    };
    expect(refusal(check({}, other))).toBe(ASSISTANT_BASE_URL_MESSAGE);
    const withAddress = { ...other, baseUrl: " https://llm.example.org/v1 " };
    expect(check({}, withAddress)).toEqual({
      ok: true,
      settings: { ...other, baseUrl: "https://llm.example.org/v1" },
    });
    expect(
      refusal(check({}, { ...SAVED, baseUrl: "https://x.example.org" })),
    ).toBe(ASSISTANT_BASE_URL_MESSAGE);
  });
});

describe("choosing a provider or model", () => {
  const entries = (numbers: Partial<NumberDraft> = {}) => ({
    fields: SAVED,
    numbers: { ...numbersOf(SAVED), ...numbers },
  });

  it("brings the provider's first model and list prices, and keeps the cap", () => {
    const start = defaultAssistantModel("openai");
    const next = chooseProvider(entries({ monthlyCapUsd: "17" }), "openai");
    expect(next.fields.provider).toBe("openai");
    expect(next.fields.model).toBe(start.id);
    expect(next.numbers).toEqual({
      monthlyCapUsd: "17",
      inputUsdPerMillion: String(start.prices.inputUsdPerMillion),
      outputUsdPerMillion: String(start.prices.outputUsdPerMillion),
    });
  });

  it("starts Other blank and unpriced, so it is refused until filled in", () => {
    const next = chooseProvider(entries(), "other");
    expect([next.fields.model, next.numbers.inputUsdPerMillion]).toEqual([
      "",
      "0",
    ]);
    expect(refusal(checkSettings(next.fields, next.numbers))).toContain(
      "Enter",
    );
  });

  it("follows a listed model's price, and leaves a typed model's prices", () => {
    const [first, second] = ASSISTANT_PROVIDERS.anthropic.models;
    const listed = chooseModel(entries(), second.id);
    expect(listed.fields.model).toBe(second.id);
    expect(listed.numbers.inputUsdPerMillion).toBe(
      String(second.prices.inputUsdPerMillion),
    );
    expect(first.prices).not.toEqual(second.prices);
    const typed = chooseModel(
      entries({ inputUsdPerMillion: "3.5" }),
      "my-model",
    );
    expect(typed.fields.model).toBe("my-model");
    expect(typed.numbers.inputUsdPerMillion).toBe("3.5");
  });
});

describe("leavesKeyUnusable", () => {
  const other = {
    ...SAVED,
    provider: "other" as const,
    baseUrl: "https://a.example.org",
  };

  it("is true for another provider, false for the same one", () => {
    expect(leavesKeyUnusable(SAVED, { ...SAVED, provider: "openai" })).toBe(
      true,
    );
    expect(leavesKeyUnusable(SAVED, { ...SAVED, enabled: true })).toBe(false);
  });

  it("is true for another address under Other, however it is spaced", () => {
    expect(
      leavesKeyUnusable(other, { ...other, baseUrl: "https://b.example.org" }),
    ).toBe(true);
    expect(
      leavesKeyUnusable(other, {
        ...other,
        baseUrl: " https://a.example.org ",
      }),
    ).toBe(false);
  });
});

describe("isDirty", () => {
  const entries = (
    fields: Partial<AssistantSettings> = {},
    numbers: Partial<NumberDraft> = {},
  ): Entries => ({
    fields: { ...SAVED, ...fields },
    numbers: { ...numbersOf(SAVED), ...numbers },
  });

  it("is false for the saved settings as they are", () => {
    expect(isDirty(SAVED, entries())).toBe(false);
  });

  it.each([
    ["on or off", entries({ enabled: true })],
    ["the provider", entries({ provider: "openai" })],
    ["the model", entries({ model: "another-model" })],
    ["the address", entries({ baseUrl: "https://a.example.org" })],
    ["the cap", entries({}, { monthlyCapUsd: "40" })],
    ["the input price", entries({}, { inputUsdPerMillion: "9" })],
    ["the output price", entries({}, { outputUsdPerMillion: "9" })],
  ])("is true once %s is changed", (_part, changed) => {
    expect(isDirty(SAVED, changed)).toBe(true);
  });

  it("is false again once a change is undone", () => {
    const changed = chooseProvider(entries(), "openai");
    expect(isDirty(SAVED, changed)).toBe(true);
    expect(isDirty(SAVED, chooseProvider(changed, SAVED.provider))).toBe(false);
  });
});

describe("assistantPill and monthLine", () => {
  const status = (
    settings: Partial<AssistantSettings>,
    configured: boolean,
  ): AssistantStatus => ({
    settings: { ...SAVED, ...settings },
    configured,
    spentUsd: 1.5,
    nearCap: false,
    month: "2026-12",
  });

  it("says Off, On or Needs a key", () => {
    expect(assistantPill(status({ enabled: false }, true))).toEqual({
      tone: "neutral",
      label: "Off",
    });
    expect(assistantPill(status({ enabled: true }, true))).toEqual({
      tone: "good",
      label: "On",
    });
    expect(assistantPill(status({ enabled: true }, false))).toEqual({
      tone: "warn",
      label: "Needs a key",
    });
  });

  it("writes this month's spend against the cap in dollars", () => {
    expect(monthLine(status({ monthlyCapUsd: 25 }, true))).toBe(
      "This month: $1.50 of $25.00",
    );
    expect(NEAR_CAP_NOTICE).toBe("80% of this month's Ask AI budget is used.");
  });
});

describe("submitKey", () => {
  it("sends the trimmed key once with the version, and says ok", async () => {
    const send = vi.fn().mockResolvedValue(null);
    expect(await submitKey(send, `  ${KEY}\n`, 4)).toEqual({ ok: true });
    expect(send).toHaveBeenCalledExactlyOnceWith({ key: KEY, version: 4 });
  });

  it("refuses a key the domain refuses, unsent, with its message", async () => {
    const send = vi.fn();
    for (const typed of ["", "short", `${KEY} ${KEY}`])
      expect(await submitKey(send, typed, 1)).toEqual({
        ok: false,
        message: KEY_MESSAGE,
      });
    expect(send).not.toHaveBeenCalled();
  });

  it("shows the server's refusal as written", async () => {
    const refusal =
      "This record was changed by someone else. Review the differences.";
    const send = vi.fn().mockRejectedValue(new ConvexError(refusal));
    expect(await submitKey(send, KEY, 1)).toEqual({
      ok: false,
      message: refusal,
    });
  });

  it("hides the client's wrapper behind the fallback", async () => {
    const send = vi
      .fn()
      .mockRejectedValue(
        new Error("[CONVEX A(assistantSettings:replaceKey)] Server Error"),
      );
    expect(await submitKey(send, KEY, 1)).toEqual({
      ok: false,
      message: KEY_FAILED,
    });
  });

  it("never returns a message that quotes the key", async () => {
    const send = vi.fn().mockRejectedValue(new Error(`Bad key ${KEY} refused`));
    const outcome = await submitKey(send, `  ${KEY}  `, 1);
    expect(outcome).toEqual({ ok: false, message: KEY_FAILED });
    expect(JSON.stringify(outcome)).not.toContain(KEY);
  });
});
