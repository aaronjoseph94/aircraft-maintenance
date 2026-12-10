/**
 * Responsibility: Admits each Ask AI question (who asks, in which program,
 *   whether Ask AI is on, the monthly cap and the per-person rate limit) and
 *   meters every provider call into the monthly ledger.
 * Layer: Server. Internal mutations; the cap rules are
 *   src/domain/assistantCap.
 * Dependencies: convex (access, assistantStore, programContext, rateLimits,
 *   recordsZone, userErrors), src/domain (assistantCap, assistantChat,
 *   assistantSettings, programs).
 *
 * Neither the question, the chat's earlier turns nor the answer is stored:
 * the ledger keeps only who asked, in which program, and the tokens and cost.
 */
import { ConvexError, v, type Infer } from "convex/values";
import { internalMutation, type MutationCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { currentUser } from "./access";
import {
  keyMatches,
  monthSpendMicros,
  readAssistant,
  type StoredAssistant,
  type StoredAssistantWithKey,
} from "./assistantStore";
import { checkContext } from "./programContext";
import { DAY, HOUR, consumeAll } from "./rateLimits";
import { recordsDate } from "./recordsZone";
import { exposeRejections } from "./userErrors";
import {
  capMonth,
  capNearlyReached,
  capReached,
  capUsedUpMessage,
  usageCostMicros,
  type TokenPrices,
} from "../src/domain/assistantCap";
import {
  assistantHistorySchema,
  type AssistantExchange,
} from "../src/domain/assistantChat";
import {
  ASSISTANT_BASE_URL_MESSAGE,
  ASSISTANT_OFF_MESSAGE,
  assistantBaseUrl,
  assistantQuestionSchema,
  isApiRoot,
  type AssistantSettings,
} from "../src/domain/assistantSettings";
import { activeProgram } from "../src/domain/programs";

/** Questions one person may ask in an hour. */
export const ASSISTANT_HOURLY_LIMIT = 20;
/** Questions one person may ask in a UTC day. */
export const ASSISTANT_DAILY_LIMIT = 100;

/**
 * The arguments of a question. `ask` takes them and `admit` checks them, so
 * both name the same fields. `history` is optional so an app cached before
 * follow-ups still asks.
 */
export const askArgs = {
  programUuid: v.optional(v.string()),
  question: v.string(),
  history: v.optional(
    v.array(v.object({ question: v.string(), answer: v.string() })),
  ),
};

/** What an admitted question may use: the settings and the sealed key. */
export interface Admission {
  userId: string;
  /** The Flight Program the question is counted under; "" for a system
   * administrator in the unassigned records. */
  programUuid: string;
  /** The cap month the question's calls are counted in, YYYY-MM. */
  month: string;
  /** The records date the model is told, YYYY-MM-DD. */
  today: string;
  /** The question as asked, trimmed. */
  question: string;
  /** The chat's earlier turns, oldest first and trimmed; empty for a first
   * question. */
  history: AssistantExchange[];
  settings: AssistantSettings;
  /** The API root the key was saved for, and the only host it is sent to. */
  baseUrl: string;
  sealedKey: string;
}

/**
 * Admits one question, in one transaction, and counts it against the person's
 * limits. The checks run in the order below and the first to fail decides the
 * refusal; a refused question counts against nothing.
 *
 * @param programUuid - The Flight Program the panel was opened in; none for
 *   a system administrator in the unassigned records.
 * @param question - The question as typed.
 * @param history - The chat's earlier question and answer pairs, oldest
 *   first; none for a first question.
 * @returns What the action needs to make the calls, the question and the
 *   earlier turns trimmed.
 * @throws {Error} The session refusal of currentUser.
 * @throws {ConvexError} In this order: the refusals of checkContext
 *   ("Flight Program permission denied." without read permission, which is
 *   all a retired board group gives; "Aircraft owner access is read-only.";
 *   "Flight Program changed. Reopen the form in the correct program.");
 *   "Ask a question of up to 2,000 characters."; "Ask AI takes up to 3
 *   earlier questions and answers."; ASSISTANT_OFF_MESSAGE (off, or no key
 *   saved for the provider and API root in force); the API-address message
 *   for a root that is not a public https root; "This month's Ask AI budget
 *   is used up; it resets on 1 <Month>."; "You've asked Ask AI 20 questions
 *   this hour. Try again later." or "You've asked Ask AI 100 questions today.
 *   Try again tomorrow."
 */
export const admit = internalMutation({
  args: askArgs,
  handler: async (ctx, args): Promise<Admission> => {
    const user = await currentUser(ctx);
    const programUuid = await assertProgram(ctx, user, args.programUuid);
    const chat = exposeRejections(() => ({
      question: assistantQuestionSchema.parse(args.question),
      history: assistantHistorySchema.parse(args.history ?? []),
    }));
    const stored = await readAssistant(ctx);
    assertAskable(stored);
    const baseUrl = assistantBaseUrl(stored.settings);
    const month = capMonth(Date.now());
    await assertUnderCap(ctx, stored.settings, month);
    await consumeAll(ctx, askAllowances(user._id));
    return {
      userId: user._id,
      programUuid,
      month,
      today: await recordsDate(ctx, Date.now()),
      question: chat.question,
      history: chat.history,
      settings: stored.settings,
      baseUrl,
      sealedKey: stored.row.key,
    };
  },
});

// The prices are typed for a model, so the two travel together.
const admittedModelValidator = v.object({
  model: v.string(),
  inputUsdPerMillion: v.number(),
  outputUsdPerMillion: v.number(),
});
type AdmittedModel = Infer<typeof admittedModelValidator>;

/**
 * Adds one provider call's tokens and cost to the person's ledger row for the
 * month and program. Never stores text. The call is metered even when the
 * question must stop: it was made and billed. It is priced at the prices
 * typed for the model it ran on: those the question was admitted with, or,
 * while the model is unchanged, the dearer of those and today's for each of
 * input and output, so a price corrected mid-question never leaves a call
 * under either figure.
 *
 * @param month - The cap month the call is counted in, YYYY-MM.
 * @param programUuid - The Flight Program the question was asked in.
 * @param userId - The person who asked.
 * @param inputTokens - Tokens read, as reported or estimated.
 * @param outputTokens - Tokens written, as reported or estimated.
 * @param sealedKey - The sealed key the question was admitted with.
 * @param admitted - The model the question was admitted with, which it keeps
 *   calling, and the prices typed for it.
 * @returns Whether the month has now reached its cap, whether it has reached
 *   80% of it, and whether the question must stop: Ask AI has been switched
 *   off, or the provider, the API address, the model or the key is no longer
 *   the one the question was admitted with. The loop makes no call after
 *   `stopped` or `capReached`.
 */
export const record = internalMutation({
  args: {
    month: v.string(),
    programUuid: v.string(),
    userId: v.string(),
    inputTokens: v.number(),
    outputTokens: v.number(),
    sealedKey: v.string(),
    admitted: admittedModelValidator,
  },
  handler: async (ctx, { sealedKey, admitted, ...call }) => {
    const stored = await readAssistant(ctx);
    const costMicros = usageCostMicros(
      call,
      meteredPrices(admitted, stored.settings),
    );
    await addToLedger(ctx, { ...call, costMicros });
    const spent = await monthSpendMicros(ctx, call.month);
    const { monthlyCapUsd } = stored.settings;
    return {
      capReached: capReached(monthlyCapUsd, spent),
      nearCap: capNearlyReached(monthlyCapUsd, spent),
      stopped: !isStillAdmitted(stored, sealedKey, admitted),
    };
  },
});

// Ask AI sends text out of the install, so it takes the gate every
// program-scoped command takes: read permission, and no owner view, which is
// read-only by design. A system administrator working in the
// unassigned records has no program; their calls are counted under "".
async function assertProgram(
  ctx: MutationCtx,
  user: Doc<"users">,
  expected: string | undefined,
) {
  const state = await checkContext(ctx, expected, user);
  return activeProgram(state) ?? "";
}

// A question may go on while Ask AI is on, holds the very key it was admitted
// with, saved for the provider and root it still names, and still calls the
// model it was admitted with. Prices and the cap are not part of this: they
// are read fresh by every call.
function isStillAdmitted(
  stored: StoredAssistant,
  sealedKey: string,
  admitted: AdmittedModel,
) {
  return (
    stored.settings.enabled &&
    keyMatches(stored) &&
    stored.row.key === sealedKey &&
    stored.settings.model === admitted.model
  );
}

// A call is billed by the model it ran on, and an administrator types that
// model's prices along with it, so once the model has changed only the prices
// the question was admitted with describe the call. For the same model a
// price typed mid-question corrects a figure that was too low or too high;
// the dearer of the two never meters a call under either, and a lowered price
// costs at most the question's remaining calls at the old figure.
function meteredPrices(
  admitted: AdmittedModel,
  now: AssistantSettings,
): TokenPrices {
  if (now.model !== admitted.model) return admitted;
  return {
    inputUsdPerMillion: Math.max(
      admitted.inputUsdPerMillion,
      now.inputUsdPerMillion,
    ),
    outputUsdPerMillion: Math.max(
      admitted.outputUsdPerMillion,
      now.outputUsdPerMillion,
    ),
  };
}

// The key is sent only to the root it was saved for, and that root must still
// be a public https address even if the row was changed behind the app.
function assertAskable(
  stored: StoredAssistant,
): asserts stored is StoredAssistantWithKey {
  if (!stored.settings.enabled || !keyMatches(stored))
    throw new ConvexError(ASSISTANT_OFF_MESSAGE);
  if (!isApiRoot(assistantBaseUrl(stored.settings)))
    throw new ConvexError(ASSISTANT_BASE_URL_MESSAGE);
}

async function assertUnderCap(
  ctx: MutationCtx,
  settings: AssistantSettings,
  month: string,
) {
  const spent = await monthSpendMicros(ctx, month);
  if (capReached(settings.monthlyCapUsd, spent))
    throw new ConvexError(capUsedUpMessage(month));
}

function askAllowances(userId: string) {
  return [
    {
      key: `assistant:hour:${userId}`,
      limit: ASSISTANT_HOURLY_LIMIT,
      windowMs: HOUR,
      message: `You've asked Ask AI ${ASSISTANT_HOURLY_LIMIT} questions this hour. Try again later.`,
    },
    {
      key: `assistant:day:${userId}`,
      limit: ASSISTANT_DAILY_LIMIT,
      windowMs: DAY,
      message: `You've asked Ask AI ${ASSISTANT_DAILY_LIMIT} questions today. Try again tomorrow.`,
    },
  ];
}

async function addToLedger(
  ctx: MutationCtx,
  entry: {
    month: string;
    programUuid: string;
    userId: string;
    inputTokens: number;
    outputTokens: number;
    costMicros: number;
  },
) {
  const row = await ctx.db
    .query("assistantUsage")
    .withIndex("month", (q) =>
      q
        .eq("month", entry.month)
        .eq("programUuid", entry.programUuid)
        .eq("userId", entry.userId),
    )
    .unique();
  if (!row) {
    await ctx.db.insert("assistantUsage", { ...entry, calls: 1 });
    return;
  }
  await ctx.db.patch(row._id, {
    calls: row.calls + 1,
    inputTokens: row.inputTokens + entry.inputTokens,
    outputTokens: row.outputTokens + entry.outputTokens,
    costMicros: row.costMicros + entry.costMicros,
  });
}
