/**
 * Responsibility: The model providers Ask AI can use: each one's label,
 *   protocol, base URL, models with their prices, and sign-up page.
 * Layer: Domain. Static data and lookups; no I/O, no React.
 * Dependencies: ./assistantCap (types).
 *
 * Models and prices are list values as read on 6 Dec 2026 from each
 * provider's own model or price page; an administrator edits the prices in
 * Settings → System when a provider changes them. Where a price depends on
 * the hour or the prompt's size, the table holds the peak or short-prompt
 * rate that an Ask AI question pays.
 */
import type { TokenPrices } from "./assistantCap";

/** A provider an administrator can choose for Ask AI. */
export type AssistantProvider =
  | "anthropic"
  | "openai"
  | "groq"
  | "openrouter"
  | "gemini"
  | "mistral"
  | "deepseek"
  | "xai"
  | "other";

/** The API a provider speaks: Anthropic Messages, or OpenAI-compatible chat
 * completions with tool calls. */
export type AssistantProtocol = "anthropic" | "openai";

/** A model Settings offers, with its list price. */
export interface AssistantModel {
  /** The model name as the provider's API takes it. */
  id: string;
  prices: TokenPrices;
}

/** What the app knows about one provider. */
export interface AssistantProviderInfo {
  label: string;
  protocol: AssistantProtocol;
  /** The API root; "" for "other", whose root the administrator enters. */
  baseUrl: string;
  /** The models Settings offers, the default first; none for "other",
   * whose model the administrator types. */
  models: readonly AssistantModel[];
  /** Where an administrator signs up and creates a key; "" for "other". */
  signUp: string;
  /** The request field that limits output tokens: OpenAI's own API refuses
   * max_tokens on its newer models, most compatible APIs only know it. */
  outputLimitField: "max_tokens" | "max_completion_tokens";
}

/** Every provider, in the order the dropdown lists them. */
export const ASSISTANT_PROVIDER_ORDER: readonly AssistantProvider[] = [
  "anthropic",
  "openai",
  "groq",
  "openrouter",
  "gemini",
  "mistral",
  "deepseek",
  "xai",
  "other",
];

const model = (id: string, input: number, output: number): AssistantModel => ({
  id,
  prices: { inputUsdPerMillion: input, outputUsdPerMillion: output },
});

// "Other" starts blank and free: its model and prices are unknown until the
// administrator enters them.
const UNLISTED_DEFAULT = model("", 0, 0);

/** Each provider's details, the one table the server and Settings read. */
export const ASSISTANT_PROVIDERS: Record<
  AssistantProvider,
  AssistantProviderInfo
> = {
  anthropic: {
    label: "Anthropic",
    protocol: "anthropic",
    baseUrl: "https://api.anthropic.com",
    models: [
      model("claude-opus-5-5", 4, 20),
      model("claude-sonnet-5-5", 2, 10),
      model("claude-haiku-5-5", 0.1, 0.5),
    ],
    signUp: "https://console.anthropic.com/",
    outputLimitField: "max_tokens",
  },
  openai: {
    label: "OpenAI",
    protocol: "openai",
    baseUrl: "https://api.openai.com/v1",
    models: [
      model("gpt-5", 1.25, 10),
      model("gpt-5-mini", 0.25, 2),
      model("gpt-6.2-sol", 2, 10),
      model("gpt-6-luna", 0.1, 0.5),
    ],
    signUp: "https://platform.openai.com/api-keys",
    outputLimitField: "max_completion_tokens",
  },
  groq: {
    label: "Groq",
    protocol: "openai",
    baseUrl: "https://api.groq.com/openai/v1",
    models: [
      model("llama-3.3-70b-versatile", 0.59, 0.79),
      model("openai/gpt-oss-120b", 0.33, 0.71),
      model("openai/gpt-oss-20b", 0.17, 0.36),
    ],
    signUp: "https://console.groq.com/keys",
    outputLimitField: "max_tokens",
  },
  openrouter: {
    label: "OpenRouter",
    protocol: "openai",
    baseUrl: "https://openrouter.ai/api/v1",
    models: [
      model("openai/gpt-5-mini", 0.25, 2),
      model("anthropic/claude-sonnet-5.5", 2, 10),
      model("google/gemini-3.1-flash-lite", 0.25, 1.5),
    ],
    signUp: "https://openrouter.ai/keys",
    outputLimitField: "max_tokens",
  },
  gemini: {
    label: "Google Gemini",
    protocol: "openai",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    models: [
      model("gemini-3.5-flash-lite", 0.3, 2.5),
      model("gemini-3.1-flash-lite", 0.25, 1.5),
      model("gemini-2.5-flash-lite", 0.1, 0.4),
    ],
    signUp: "https://aistudio.google.com/apikey",
    outputLimitField: "max_tokens",
  },
  mistral: {
    label: "Mistral",
    protocol: "openai",
    baseUrl: "https://api.mistral.ai/v1",
    models: [model("mistral-large-latest", 2, 6)],
    signUp: "https://console.mistral.ai/api-keys",
    outputLimitField: "max_tokens",
  },
  deepseek: {
    label: "DeepSeek",
    protocol: "openai",
    baseUrl: "https://api.deepseek.com/v1",
    models: [
      model("deepseek-flash", 0.3, 1.2),
      model("deepseek-v4-pro", 1.32, 3.96),
    ],
    signUp: "https://platform.deepseek.com/api_keys",
    outputLimitField: "max_tokens",
  },
  xai: {
    label: "xAI",
    protocol: "openai",
    baseUrl: "https://api.x.ai/v1",
    models: [model("grok-4.7", 2, 6), model("grok-4.3", 1.25, 2.5)],
    signUp: "https://console.x.ai/",
    outputLimitField: "max_tokens",
  },
  other: {
    label: "Other (OpenAI-compatible)",
    protocol: "openai",
    baseUrl: "",
    models: [],
    signUp: "",
    outputLimitField: "max_tokens",
  },
};

/**
 * The model a provider starts on.
 *
 * @param provider - The provider chosen.
 * @returns Its first listed model, or a blank id at $0 for "other".
 */
export function defaultAssistantModel(
  provider: AssistantProvider,
): AssistantModel {
  return ASSISTANT_PROVIDERS[provider].models[0] ?? UNLISTED_DEFAULT;
}

/**
 * A model from a provider's list, found by its id.
 *
 * @param provider - The provider whose list is searched.
 * @param id - The model name as the provider's API takes it.
 * @returns The listed model, or undefined when the provider does not list it.
 */
export function findAssistantModel(
  provider: AssistantProvider,
  id: string,
): AssistantModel | undefined {
  return ASSISTANT_PROVIDERS[provider].models.find((m) => m.id === id);
}
