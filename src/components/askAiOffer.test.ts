/**
 * Responsibility: Pins when the Ask AI sidebar offers to send a question and
 *   the disclosure beside the button: nothing until the server has said Ask AI
 *   is on, the message for each state that stops it, the order those states
 *   win in, the provider the line names (from its id, never an address), and
 *   when the device may ask the server at all.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/askAiOffer.ts, src/domain/assistantProviders.ts,
 *   src/domain/assistantSettings.ts.
 */
import { describe, expect, it } from "vitest";
import {
  ASSISTANT_PROVIDERS,
  ASSISTANT_PROVIDER_ORDER,
} from "../domain/assistantProviders";
import type { AssistantAvailability } from "../domain/assistantSettings";
import {
  askOffer,
  disclosureText,
  needsAvailability,
  type AskContext,
} from "./askAiOffer";

const UNAVAILABLE =
  "Ask AI needs a connection and a provider key from a system administrator. Search still works.";
const NOT_SET_UP =
  "Ask AI is not set up. A system administrator can switch it on in Settings → System.";
const NOT_FOR_VIEW =
  "Ask AI is not available with your access. Search still works.";
const UNKNOWN_PROVIDER = "the AI provider your administrator set up";

const READY: AskContext = { live: true, reducedView: false, mayRead: true };
const ON: AssistantAvailability = { on: true, provider: "anthropic" };

describe("askOffer", () => {
  it("offers the button once the server says Ask AI is on", () => {
    expect(askOffer({ ...READY, availability: ON })).toEqual({
      kind: "ask",
      provider: ASSISTANT_PROVIDERS.anthropic.label,
    });
  });

  it("offers nothing, and says nothing, until the server has answered", () => {
    expect(askOffer(READY)).toEqual({ kind: "none" });
  });

  it.each([
    ["offline or in the demo", { ...READY, live: false }, UNAVAILABLE],
    ["an owner or board view", { ...READY, reducedView: true }, NOT_FOR_VIEW],
    ["a member without read", { ...READY, mayRead: false }, NOT_FOR_VIEW],
    [
      "Ask AI off, or on with no key for its provider and address",
      { ...READY, availability: { on: false } },
      NOT_SET_UP,
    ],
  ] as const)("offers no button for %s", (_state, context, text) => {
    expect(askOffer(context)).toEqual({ kind: "message", text });
  });

  it("gives the first reason that applies: offline, then view, then off", () => {
    const everything: AskContext = {
      live: false,
      reducedView: true,
      mayRead: false,
      availability: { on: false },
    };
    expect(askOffer(everything)).toEqual({
      kind: "message",
      text: UNAVAILABLE,
    });
    expect(askOffer({ ...everything, live: true })).toEqual({
      kind: "message",
      text: NOT_FOR_VIEW,
    });
    expect(
      askOffer({
        ...everything,
        live: true,
        reducedView: false,
        mayRead: true,
      }),
    ).toEqual({ kind: "message", text: NOT_SET_UP });
  });

  it("names each listed provider by its label", () => {
    for (const provider of ASSISTANT_PROVIDER_ORDER) {
      if (provider === "other") continue;
      const offer = askOffer({
        ...READY,
        availability: { on: true, provider },
      });
      expect(offer).toEqual({
        kind: "ask",
        provider: ASSISTANT_PROVIDERS[provider].label,
      });
    }
  });

  it("names no address for Other, only that the administrator chose it", () => {
    expect(
      askOffer({ ...READY, availability: { on: true, provider: "other" } }),
    ).toEqual({ kind: "ask", provider: UNKNOWN_PROVIDER });
  });
});

describe("needsAvailability", () => {
  it("is true only where a question could be asked at all", () => {
    expect(needsAvailability(READY)).toBe(true);
    expect(needsAvailability({ ...READY, live: false })).toBe(false);
    expect(needsAvailability({ ...READY, reducedView: true })).toBe(false);
    expect(needsAvailability({ ...READY, mayRead: false })).toBe(false);
  });
});

describe("disclosureText", () => {
  it("says what leaves the device and where it goes", () => {
    expect(disclosureText("Anthropic")).toBe(
      "Ask AI sends your question, and the record details needed to answer it, to Anthropic. Answers can be wrong: check the record.",
    );
  });

  it("reads as a sentence for an unknown provider", () => {
    expect(disclosureText(UNKNOWN_PROVIDER)).toBe(
      "Ask AI sends your question, and the record details needed to answer it, to the AI provider your administrator set up. Answers can be wrong: check the record.",
    );
  });
});
