/**
 * Responsibility: Ask AI's deployment-wide settings: their shape and limits,
 *   the defaults, the key's format, what the change log records, and what a
 *   member who is no administrator may learn of them.
 * Layer: Domain. Pure rules shared by Settings and Convex; no I/O.
 * Dependencies: zod, ./assistantCap, ./assistantChat (type),
 *   ./assistantProviders.
 *
 * A system administrator sets these for the whole app. The provider key is
 * never part of them: it is sealed on the server (convex/secrets.ts), and
 * only whether one is saved leaves it.
 */
import { z } from "zod";
import { monthlyCapSchema, tokenPriceSchema } from "./assistantCap";
import type { AssistantSource } from "./assistantChat";
import {
  ASSISTANT_PROVIDERS,
  ASSISTANT_PROVIDER_ORDER,
  defaultAssistantModel,
  findAssistantModel,
  type AssistantProvider,
} from "./assistantProviders";

/** The change log's entity for the Ask AI settings. */
export const ASSISTANT_SETTINGS_ENTITY = "assistant-settings";
/** The change log's entity for the Ask AI provider key. */
export const ASSISTANT_KEY_ENTITY = "assistant-key";
/** The longest question Ask AI takes, in characters. */
export const ASSISTANT_QUESTION_MAX_LENGTH = 2000;
/** The refusal while Ask AI is off or has no key for its provider. */
export const ASSISTANT_OFF_MESSAGE =
  "Ask AI is not set up. A system administrator can switch it on in Settings → System.";

/** Why Ask AI cannot answer offline or in the demo, where search still works. */
export const ASSISTANT_UNAVAILABLE_MESSAGE =
  "Ask AI needs a connection and a provider key from a system administrator. Search still works.";

const QUESTION_MESSAGE = "Ask a question of up to 2,000 characters.";
const MODEL_MESSAGE =
  "Enter the model name as the provider writes it: letters, digits and . _ - : / @, up to 200.";
/** The refusal of an API address that is not a public https root. */
export const ASSISTANT_BASE_URL_MESSAGE =
  "Enter the provider's API address, starting with https://.";
const KEY_MESSAGE =
  "Enter the provider's API key: 16 to 512 letters, digits or symbols, without spaces.";
const URL_MAX_LENGTH = 300;
// Names no public DNS answers for, or that reach a private network by
// convention (RFC 6761, RFC 8375 and common router and office use).
const NON_PUBLIC_SUFFIXES = [
  "localhost",
  "local",
  "internal",
  "lan",
  "home.arpa",
  "test",
  "invalid",
  "example",
] as const;
// Two or more non-empty labels, so a trailing dot or "a..b" is refused too.
const DNS_NAME = /^(?:[a-z0-9-]+\.)+[a-z0-9-]+$/;
const IPV4_LITERAL = /^\d+(\.\d+){3}$/;
const MODEL_MAX_LENGTH = 200;
const KEY_MIN_LENGTH = 16;
const KEY_MAX_LENGTH = 512;

/** Ask AI's settings as stored and as the form edits them. */
export interface AssistantSettings {
  enabled: boolean;
  provider: AssistantProvider;
  model: string;
  /** The API root for "other"; "" for every listed provider. */
  baseUrl: string;
  monthlyCapUsd: number;
  inputUsdPerMillion: number;
  outputUsdPerMillion: number;
  /** Bumped by each save; a stale form is refused. */
  version: number;
}

/** What a system administrator sees in Settings → System → Ask AI. */
export interface AssistantStatus {
  settings: AssistantSettings;
  /** Whether a key is saved for the chosen provider. */
  configured: boolean;
  /** This month's spend, in dollars. */
  spentUsd: number;
  /** Whether the spend has reached 80% of the cap. */
  nearCap: boolean;
  /** The cap month, YYYY-MM. */
  month: string;
}

/**
 * What a member Ask AI would answer may learn about it: whether a question
 * can be answered now and, only then, which provider receives it. The
 * provider is named by id; no address, model, price, cap, spend or key state
 * is part of it, so the whole answer is "on and where", or "off".
 */
export type AssistantAvailability =
  { on: false } | { on: true; provider: AssistantProvider };

/** What Ask AI answers a question with. */
export interface AssistantAnswer {
  /** The answer as plain text, or why there is none. */
  answer: string;
  /** Whether this month's spend has reached 80% of the cap. */
  nearCap: boolean;
  /**
   * What the answer read, in ASSISTANT_SOURCES order; empty when it read no
   * tool. Absent from a server older than this field.
   */
  sources?: AssistantSource[];
}

/** Off, Anthropic's default model and price, a $25 cap, version 0. */
export const DEFAULT_ASSISTANT_SETTINGS: AssistantSettings = {
  enabled: false,
  provider: "anthropic",
  model: defaultAssistantModel("anthropic").id,
  baseUrl: "",
  monthlyCapUsd: 25,
  ...defaultAssistantModel("anthropic").prices,
  version: 0,
};

/**
 * Valid Ask AI settings. "Other" needs a public https API root
 * ({@link isApiRoot}); every other provider needs "" there.
 *
 * @throws {z.ZodError} From `parse()`, with the messages above and those of
 *   monthlyCapSchema and tokenPriceSchema.
 */
export const assistantSettingsSchema: z.ZodType<AssistantSettings> = z
  .object({
    enabled: z.boolean(),
    provider: z.enum(ASSISTANT_PROVIDER_ORDER),
    model: z
      .string()
      .trim()
      .min(1, MODEL_MESSAGE)
      .max(MODEL_MAX_LENGTH, MODEL_MESSAGE)
      .regex(/^[A-Za-z0-9._:/@-]+$/, MODEL_MESSAGE),
    baseUrl: z.string().trim().max(URL_MAX_LENGTH, ASSISTANT_BASE_URL_MESSAGE),
    monthlyCapUsd: monthlyCapSchema,
    inputUsdPerMillion: tokenPriceSchema,
    outputUsdPerMillion: tokenPriceSchema,
    version: z.number().int().nonnegative(),
  })
  .refine(
    (s) => (s.provider === "other" ? isApiRoot(s.baseUrl) : s.baseUrl === ""),
    { message: ASSISTANT_BASE_URL_MESSAGE, path: ["baseUrl"] },
  );

/**
 * A provider API key as entered: printable ASCII without spaces.
 *
 * @throws {z.ZodError} From `parse()`: "Enter the provider's API key: 16 to
 *   512 letters, digits or symbols, without spaces."
 */
export const assistantKeySchema = z
  .string()
  .trim()
  .min(KEY_MIN_LENGTH, KEY_MESSAGE)
  .max(KEY_MAX_LENGTH, KEY_MESSAGE)
  .regex(/^[\x21-\x7e]+$/, KEY_MESSAGE);

/**
 * A question as asked: trimmed, not empty, at most
 * ASSISTANT_QUESTION_MAX_LENGTH characters.
 *
 * @throws {z.ZodError} From `parse()`: "Ask a question of up to 2,000
 *   characters."
 */
export const assistantQuestionSchema = boundedText(
  ASSISTANT_QUESTION_MAX_LENGTH,
  QUESTION_MESSAGE,
);

/**
 * Text a person typed, bounded the way it is sent to the provider: trimmed,
 * not empty, and at most `max` UTF-16 characters, an emoji counting two.
 *
 * @param max - The most characters kept after trimming.
 * @param message - The one text every fault is refused with.
 * @returns A schema that parses to the trimmed text.
 * @throws {z.ZodError} From `parse()`, with `message`, for text that is blank
 *   or longer than `max`.
 */
export function boundedText(max: number, message: string) {
  // zod's own `.max()` counts code points, so it would let through twice the
  // limit in emoji; the request, the question box and the ADR's bounds all
  // count UTF-16 units, as String.length does.
  return z
    .string()
    .trim()
    .min(1, message)
    .refine((text) => text.length <= max, message);
}

/**
 * The settings a provider change leads to.
 *
 * @param settings - The settings being edited.
 * @param provider - The provider chosen.
 * @returns A copy with the provider's default model and price, and no base
 *   URL unless it is "other", whose URL is kept.
 */
export function withProvider(
  settings: AssistantSettings,
  provider: AssistantProvider,
): AssistantSettings {
  const start = defaultAssistantModel(provider);
  return {
    ...settings,
    provider,
    model: start.id,
    baseUrl: provider === "other" ? settings.baseUrl : "",
    ...start.prices,
  };
}

/**
 * The settings a model change leads to: the model, and its list price when
 * the provider lists it. A typed or unlisted model keeps the prices entered.
 *
 * @param settings - The settings being edited; their provider's list is read.
 * @param model - The model chosen or typed.
 * @returns A copy with the model, and the listed price if there is one.
 */
export function withModel(
  settings: AssistantSettings,
  model: string,
): AssistantSettings {
  const listed = findAssistantModel(settings.provider, model);
  return { ...settings, model, ...listed?.prices };
}

/**
 * The API root requests go to.
 *
 * @param settings - The settings in force.
 * @returns The provider's own root, or the one entered for "other".
 */
export function assistantBaseUrl(settings: AssistantSettings): string {
  return settings.provider === "other"
    ? settings.baseUrl
    : ASSISTANT_PROVIDERS[settings.provider].baseUrl;
}

/**
 * What the change log records of a settings change: every field but the
 * version, which the row carries anyway.
 *
 * @returns A copy without `version`.
 */
export function settingsAudit(settings: AssistantSettings) {
  const { version: _version, ...fields } = settings;
  return fields;
}

/**
 * Whether an address may be an Ask AI provider's API root: a plain https
 * address whose host is a public-looking DNS name.
 *
 * A DNS name can still resolve to a private address, and the call is made
 * from the hosting provider's cloud, not the customer's network, so this
 * name check, the host pin and the refusal of redirects (convex/assistantFetch)
 * are the control, not a guarantee (ADR-0024).
 *
 * @param value - The address as typed, or the one in force.
 * @returns True for https with no credentials, query, fragment or port other
 *   than 443, and a lower-case DNS name of two or more labels that is not an
 *   IP address or a private suffix (.local, .internal, .lan, ...).
 */
export function isApiRoot(value: string): boolean {
  // Any "?" or "#" starts a query or fragment, even an empty one.
  if (!URL.canParse(value) || /[?#]/.test(value)) return false;
  const url = new URL(value);
  return (
    url.protocol === "https:" &&
    !url.username &&
    !url.password &&
    // The parser drops the default port, so an explicit :443 reads as "".
    !url.port &&
    isPublicDnsName(url.hostname)
  );
}

// The parser has already lower-cased the host and written IDNs as xn-- names.
function isPublicDnsName(hostname: string): boolean {
  if (!DNS_NAME.test(hostname) || IPV4_LITERAL.test(hostname)) return false;
  return !NON_PUBLIC_SUFFIXES.some(
    (suffix) => hostname === suffix || hostname.endsWith(`.${suffix}`),
  );
}
