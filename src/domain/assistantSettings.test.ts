/**
 * Responsibility: Pins Ask AI's settings rules: the defaults, the model and
 *   API-root checks (a table of roots allowed and refused), the key format,
 *   provider and model changes and the audit shape; and that every provider
 *   and model in the table is valid.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/domain/assistantSettings.ts,
 *   src/domain/assistantProviders.ts.
 */
import { describe, expect, it } from "vitest";
import {
  ASSISTANT_PROVIDERS,
  ASSISTANT_PROVIDER_ORDER,
  defaultAssistantModel,
} from "./assistantProviders";
import {
  ASSISTANT_OFF_MESSAGE,
  DEFAULT_ASSISTANT_SETTINGS,
  assistantBaseUrl,
  assistantKeySchema,
  assistantQuestionSchema,
  assistantSettingsSchema,
  isApiRoot,
  settingsAudit,
  withModel,
  withProvider,
} from "./assistantSettings";

const BASE_URL_MESSAGE =
  "Enter the provider's API address, starting with https://.";

const firstMessage = (value: unknown) =>
  assistantSettingsSchema.safeParse(value).error?.issues[0].message;

describe("the off message", () => {
  it("sends a system administrator to Settings → AI", () => {
    expect(ASSISTANT_OFF_MESSAGE).toBe(
      "Ask AI is not set up. A system administrator can switch it on in Settings → AI.",
    );
  });
});

describe("the provider table", () => {
  it("lists every provider once, each with an https root but Other", () => {
    expect(new Set(ASSISTANT_PROVIDER_ORDER).size).toBe(9);
    for (const id of ASSISTANT_PROVIDER_ORDER) {
      const info = ASSISTANT_PROVIDERS[id];
      if (id === "other") continue;
      expect(info.baseUrl).toMatch(/^https:\/\//);
      expect(info.signUp).toMatch(/^https:\/\//);
    }
    expect(ASSISTANT_PROVIDERS.anthropic.protocol).toBe("anthropic");
    expect(ASSISTANT_PROVIDERS.gemini.protocol).toBe("openai");
  });

  it("keeps each provider's default model first", () => {
    const defaults = ASSISTANT_PROVIDER_ORDER.map(
      (id) => defaultAssistantModel(id).id,
    );
    expect(defaults).toEqual([
      "claude-opus-5-5",
      "gpt-5",
      "llama-3.3-70b-versatile",
      "openai/gpt-5-mini",
      "gemini-3.5-flash-lite",
      "mistral-large-latest",
      "deepseek-flash",
      "grok-4.7",
      "",
    ]);
    expect(ASSISTANT_PROVIDERS.other.models).toEqual([]);
  });

  it("lists models the server accepts, once each, with a price", () => {
    for (const provider of ASSISTANT_PROVIDER_ORDER) {
      const { models } = ASSISTANT_PROVIDERS[provider];
      expect(new Set(models.map((m) => m.id)).size).toBe(models.length);
      for (const { id, prices } of models) {
        const settings = {
          ...withProvider(DEFAULT_ASSISTANT_SETTINGS, provider),
          model: id,
        };
        expect(
          assistantSettingsSchema.parse({ ...settings, ...prices }).model,
        ).toBe(id);
        expect(prices.outputUsdPerMillion).toBeGreaterThan(0);
      }
    }
  });
});

describe("assistantSettingsSchema", () => {
  it("starts off with Claude Opus 5.5 at its list price and a $25 cap", () => {
    expect(assistantSettingsSchema.parse(DEFAULT_ASSISTANT_SETTINGS)).toEqual({
      enabled: false,
      provider: "anthropic",
      model: "claude-opus-5-5",
      baseUrl: "",
      monthlyCapUsd: 25,
      inputUsdPerMillion: 4,
      outputUsdPerMillion: 20,
      version: 0,
    });
  });

  it("refuses a model name with spaces or quotes", () => {
    const bad = { ...DEFAULT_ASSISTANT_SETTINGS, model: 'gpt "5"' };
    expect(firstMessage(bad)).toMatch(/^Enter the model name/);
  });

  it("needs an https root with a host for Other, and none for the rest", () => {
    const other = withProvider(DEFAULT_ASSISTANT_SETTINGS, "other");
    const fill = { inputUsdPerMillion: 1, outputUsdPerMillion: 1, model: "m" };
    const valid = { ...other, ...fill, baseUrl: "https://llm.example.org/v1" };
    expect(assistantSettingsSchema.parse(valid).baseUrl).toBe(valid.baseUrl);
    for (const baseUrl of [
      "http://llm.example.org/v1",
      "https://localhost/v1",
      "https://user:pw@llm.example.org",
      "not a url",
    ])
      expect(firstMessage({ ...valid, baseUrl })).toBe(BASE_URL_MESSAGE);
    const listed = { ...DEFAULT_ASSISTANT_SETTINGS, baseUrl: valid.baseUrl };
    expect(firstMessage(listed)).toBe(BASE_URL_MESSAGE);
  });

  it("refuses a cap above the $200 ceiling", () => {
    const over = { ...DEFAULT_ASSISTANT_SETTINGS, monthlyCapUsd: 201 };
    expect(firstMessage(over)).toBe("Enter a monthly cap from $0 to $200.");
  });
});

describe("isApiRoot", () => {
  const ALLOWED = [
    "https://api.example-llm.com/v1",
    "https://llm.example.org",
    "https://API.Example-LLM.com/v1/",
    "https://api.example-llm.com:443/v1",
    "https://xn--mnchen-3ya.example-llm.com/v1",
  ];
  // Each is refused for the one reason in its label.
  const REFUSED: Record<string, string> = {
    "http://api.example-llm.com/v1": "not https",
    "https://user:pw@api.example-llm.com/v1": "credentials",
    "https://user@api.example-llm.com/v1": "a user name",
    "https://10.0.0.5/v1": "a private IPv4 literal",
    "https://169.254.169.254/": "the link-local metadata address",
    "https://0x7f.1/": "an IPv4 literal in another spelling",
    "https://2130706433/": "an IPv4 literal as one number",
    "https://[::1]/": "an IPv6 literal",
    "https://localhost/": "localhost",
    "https://localhost./": "localhost with a trailing dot",
    "https://app.localhost/": "a .localhost name",
    "https://box.local/": "a .local name",
    "https://svc.internal/": "an .internal name",
    "https://router.lan/": "a .lan name",
    "https://printer.home.arpa/": "a .home.arpa name",
    "https://a.test/": "a .test name",
    "https://a.invalid/": "an .invalid name",
    "https://a.example/": "an .example name",
    "https://intranet/": "no dot",
    "https://api.example-llm.com./v1": "a trailing dot",
    "https://api..example-llm.com/v1": "an empty label",
    "https://under_score.example-llm.com/v1": "a character no DNS name has",
    "https://api.example-llm.com:8443/v1": "another port",
    "https://api.example-llm.com/v1?x=1": "a query",
    "https://api.example-llm.com/v1?": "an empty query",
    "https://api.example-llm.com/v1#f": "a fragment",
    "not a url": "not a URL",
    "": "empty",
  };

  it.each(ALLOWED)("accepts %s", (root) => {
    expect(isApiRoot(root)).toBe(true);
  });

  it.each(Object.entries(REFUSED))("refuses %s: %s", (root) => {
    expect(isApiRoot(root)).toBe(false);
  });

  it("accepts the root of every listed provider", () => {
    for (const id of ASSISTANT_PROVIDER_ORDER)
      if (id !== "other")
        expect(isApiRoot(ASSISTANT_PROVIDERS[id].baseUrl)).toBe(true);
  });

  it("is what saving Other checks, with the API-address message", () => {
    const other = withProvider(DEFAULT_ASSISTANT_SETTINGS, "other");
    const base = {
      ...other,
      model: "m",
      inputUsdPerMillion: 1,
      outputUsdPerMillion: 1,
    };
    const saved = (baseUrl: string) =>
      assistantSettingsSchema.safeParse({ ...base, baseUrl });
    expect(saved("https://api.example-llm.com/v1").success).toBe(true);
    for (const root of Object.keys(REFUSED))
      expect(saved(root).error?.issues[0].message).toBe(BASE_URL_MESSAGE);
  });
});

describe("assistantKeySchema", () => {
  it("takes 16 to 512 printable characters without spaces", () => {
    expect(assistantKeySchema.parse("  not-a-real-credential ")).toBe(
      "not-a-real-credential",
    );
    for (const length of [16, 512])
      expect(assistantKeySchema.safeParse("x".repeat(length)).success).toBe(
        true,
      );
    for (const key of [
      "x".repeat(15),
      "not a real credential",
      "x".repeat(513),
    ])
      expect(assistantKeySchema.safeParse(key).success).toBe(false);
  });
});

describe("withProvider", () => {
  it("prefills the provider's default model and price", () => {
    const groq = withProvider(DEFAULT_ASSISTANT_SETTINGS, "groq");
    expect(groq).toMatchObject({
      provider: "groq",
      model: "llama-3.3-70b-versatile",
      inputUsdPerMillion: 0.59,
      outputUsdPerMillion: 0.79,
      baseUrl: "",
    });
    expect(assistantBaseUrl(groq)).toBe("https://api.groq.com/openai/v1");
  });

  it("keeps an entered root only for Other", () => {
    const entered = { ...DEFAULT_ASSISTANT_SETTINGS, baseUrl: "https://a.b" };
    expect(withProvider(entered, "other").baseUrl).toBe("https://a.b");
    expect(assistantBaseUrl(withProvider(entered, "other"))).toBe(
      "https://a.b",
    );
    expect(withProvider(entered, "openai").baseUrl).toBe("");
  });
});

describe("withModel", () => {
  it("sets a listed model and its list price", () => {
    expect(withModel(DEFAULT_ASSISTANT_SETTINGS, "claude-haiku-5-5")).toEqual({
      ...DEFAULT_ASSISTANT_SETTINGS,
      model: "claude-haiku-5-5",
      inputUsdPerMillion: 0.1,
      outputUsdPerMillion: 0.5,
    });
  });

  it("keeps the entered prices for a model the provider does not list", () => {
    const typed = { ...DEFAULT_ASSISTANT_SETTINGS, inputUsdPerMillion: 7 };
    expect(withModel(typed, "claude-opus-4-1")).toEqual({
      ...typed,
      model: "claude-opus-4-1",
    });
    const other = withProvider(typed, "other");
    expect(withModel(other, "gpt-5").inputUsdPerMillion).toBe(0);
  });
});

it("audits every setting but the version", () => {
  const audit = settingsAudit(DEFAULT_ASSISTANT_SETTINGS);
  expect(audit).not.toHaveProperty("version");
  expect(audit).toHaveProperty("monthlyCapUsd", 25);
});

it("takes a question of up to 2,000 characters", () => {
  expect(assistantQuestionSchema.parse("  When is N206MA due? ")).toBe(
    "When is N206MA due?",
  );
  for (const question of [" ", "x".repeat(2001)])
    expect(
      assistantQuestionSchema.safeParse(question).error?.issues[0].message,
    ).toBe("Ask a question of up to 2,000 characters.");
});

describe("a question's length is counted in UTF-16 characters", () => {
  const QUESTION_MESSAGE = "Ask a question of up to 2,000 characters.";
  const EMOJI = "\u{1F600}";
  const refusal = (question: string) =>
    assistantQuestionSchema.safeParse(question).error?.issues[0].message;

  it("takes exactly 2,000 characters when the last is an emoji", () => {
    expect(refusal("q".repeat(1998) + EMOJI)).toBeUndefined();
    expect(refusal(EMOJI.repeat(1000))).toBeUndefined();
  });

  it("refuses 2,001 characters, whatever they are", () => {
    expect(refusal("q".repeat(1999) + EMOJI)).toBe(QUESTION_MESSAGE);
    expect(refusal(EMOJI.repeat(1001))).toBe(QUESTION_MESSAGE);
    expect(refusal(EMOJI.repeat(2000))).toBe(QUESTION_MESSAGE);
  });
});
