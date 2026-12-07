/**
 * Responsibility: Pins when the Ask AI sidebar offers to send a question and
 *   the disclosure beside the button: the message for each state that stops
 *   it, the order those states win in, and the provider the line names.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/askAiOffer.ts, src/domain/assistantProviders.ts,
 *   src/domain/assistantSettings.ts.
 */
import { describe, expect, it } from "vitest";
import {
  ASSISTANT_PROVIDERS,
  ASSISTANT_PROVIDER_ORDER,
} from "../domain/assistantProviders";
import {
  DEFAULT_ASSISTANT_SETTINGS,
  type AssistantStatus,
} from "../domain/assistantSettings";
import { askOffer, disclosureText, type AskContext } from "./askAiOffer";

const UNAVAILABLE =
  "Ask AI needs a connection and a provider key from a system administrator. Search still works.";
const NOT_SET_UP =
  "Ask AI is not set up. A system administrator can switch it on in Settings → System.";
const NOT_FOR_VIEW =
  "Ask AI is not available with your access. Search still works.";
const UNKNOWN_PROVIDER = "the AI provider your administrator set up";

const READY: AskContext = { live: true, reducedView: false, mayRead: true };

function status(
  settings: Partial<AssistantStatus["settings"]>,
  configured = true,
): AssistantStatus {
  return {
    settings: { ...DEFAULT_ASSISTANT_SETTINGS, enabled: true, ...settings },
    configured,
    spentUsd: 0,
    nearCap: false,
    month: "2026-12",
  };
}

describe("askOffer", () => {
  it("offers the button when nothing is known to stop the server", () => {
    expect(askOffer(READY)).toEqual({
      kind: "ask",
      provider: UNKNOWN_PROVIDER,
    });
  });

  it.each([
    ["offline or in the demo", { ...READY, live: false }, UNAVAILABLE],
    ["an owner or board view", { ...READY, reducedView: true }, NOT_FOR_VIEW],
    ["a member without read", { ...READY, mayRead: false }, NOT_FOR_VIEW],
    [
      "Ask AI switched off",
      { ...READY, status: status({ enabled: false }) },
      NOT_SET_UP,
    ],
    [
      "Ask AI on with no key for its provider and address",
      { ...READY, status: status({}, false) },
      NOT_SET_UP,
    ],
  ] as const)("offers no button for %s", (_state, context, text) => {
    expect(askOffer(context)).toEqual({ kind: "message", text });
  });

  it("gives the first reason that applies: offline, then view, then off", () => {
    const everything = {
      live: false,
      reducedView: true,
      mayRead: false,
      status: status({ enabled: false }),
    };
    expect(askOffer(everything)).toEqual({
      kind: "message",
      text: UNAVAILABLE,
    });
    expect(askOffer({ ...everything, live: true })).toEqual({
      kind: "message",
      text: NOT_FOR_VIEW,
    });
  });

  it("names each listed provider by its label", () => {
    for (const provider of ASSISTANT_PROVIDER_ORDER) {
      if (provider === "other") continue;
      const offer = askOffer({ ...READY, status: status({ provider }) });
      expect(offer).toEqual({
        kind: "ask",
        provider: ASSISTANT_PROVIDERS[provider].label,
      });
    }
  });

  it("does not name the address of Other, only that the administrator chose it", () => {
    const other = status({
      provider: "other",
      baseUrl: "https://llm.example-provider.com/v1",
    });
    expect(askOffer({ ...READY, status: other })).toEqual({
      kind: "ask",
      provider: UNKNOWN_PROVIDER,
    });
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
