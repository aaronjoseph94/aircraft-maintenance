/**
 * Responsibility: Convex validators for the aircraft, flight, outbox,
 *   deferral, parts-request source, setting-version, flight-tracking and
 *   Ask AI shapes shared by convex/schema.ts and function arguments.
 * Layer: Server. Declarations only; no functions.
 * Dependencies: convex/values.
 *
 * The domain types and zod schemas in src/domain describe the same records;
 * change both together.
 */
import { v } from "convex/values";

const meter = v.union(
  v.literal("hobbs"),
  v.literal("tach"),
  v.literal("cyclic"),
  v.literal("flightTimeLog"),
);
const engine = v.union(
  v.literal("single"),
  v.literal("left"),
  v.literal("right"),
);
const placard = v.string();

/** A permission a group grants within its Flight Program. */
export const permission = v.union(
  v.literal("read"),
  v.literal("flight"),
  v.literal("discrepancy"),
  v.literal("resolve"),
  v.literal("maintenance"),
  v.literal("tracking"),
);

/**
 * Fields of an aircraft document, as stored and as an administrator creates it.
 */
export const aircraftFields = {
  twin: v.optional(v.boolean()),
  turbine: v.optional(v.boolean()),
  amphibious: v.optional(v.boolean()),
  helicopter: v.optional(v.boolean()),
  flightTimeLog: v.optional(v.boolean()),
  uuid: v.string(),
  registration: v.string(),
  make: v.string(),
  model: v.string(),
  faaSearchModel: v.optional(v.string()),
  serial: v.string(),
  program: v.string(),
  programUuid: v.optional(v.string()),
  baselineMeter: v.optional(meter),
  baselineAdjustmentSeconds: v.optional(v.number()),
  counterEvents: v.optional(
    v.array(
      v.object({
        at: v.string(),
        meter: meter,
        adjustmentSeconds: v.number(),
        currentHobbs: v.number(),
        currentTach: v.number(),
        currentCyclicHobbs: v.optional(v.number()),
        currentFlightTimeLog: v.optional(v.number()),
        cycles: v.number(),
        landings: v.number(),
        // What the administrator changed (absent on events before 2026-11-03).
        changed: v.optional(
          v.array(
            v.union(
              v.literal("meter"),
              v.literal("adjustmentSeconds"),
              v.literal("currentHobbs"),
              v.literal("currentTach"),
              v.literal("currentCyclicHobbs"),
              v.literal("currentFlightTimeLog"),
              v.literal("cycles"),
              v.literal("landings"),
            ),
          ),
        ),
        previous: v.optional(
          v.object({
            meter: v.optional(meter),
            adjustmentSeconds: v.optional(v.number()),
            currentHobbs: v.optional(v.number()),
            currentTach: v.optional(v.number()),
            currentCyclicHobbs: v.optional(v.number()),
            currentFlightTimeLog: v.optional(v.number()),
            cycles: v.optional(v.number()),
            landings: v.optional(v.number()),
          }),
        ),
      }),
    ),
  ),
  meter: meter,
  adjustmentSeconds: v.number(),
  baselineHobbs: v.number(),
  baselineTach: v.number(),
  baselineCyclicHobbs: v.optional(v.number()),
  baselineFlightTimeLog: v.optional(v.number()),
  baselineCycles: v.number(),
  baselineLandings: v.number(),
  currentHobbs: v.number(),
  currentTach: v.number(),
  currentCyclicHobbs: v.optional(v.number()),
  currentFlightTimeLog: v.optional(v.number()),
  cycles: v.number(),
  landings: v.number(),
  version: v.number(),
  latestFlightAt: v.optional(v.string()),
  operationalStatus: v.union(
    v.literal("unknown"),
    v.literal("airworthy"),
    v.literal("maintenance"),
    v.literal("grounded"),
  ),
};

const fluidValues = {
  start: v.optional(v.number()),
  added: v.optional(v.number()),
  end: v.optional(v.number()),
};

/**
 * Fields of a flight as the pilot records it: the flight document's input
 * columns, and the input of an offline flight entry.
 */
export const flightFields = {
  fuel: v.optional(
    v.object({
      unit: v.union(
        v.literal("US gal"),
        v.literal("L"),
        v.literal("lb"),
        v.literal("kg"),
      ),
      ...fluidValues,
    }),
  ),
  oil: v.optional(
    v.array(
      v.object({
        engine: engine,
        unit: v.union(v.literal("US qt"), v.literal("L"), v.literal("range")),
        addedUnit: v.optional(v.union(v.literal("US qt"), v.literal("L"))),
        inventory: v.optional(
          v.object({
            locationUuid: v.string(),
            stockUuid: v.string(),
            quantity: v.number(),
          }),
        ),
        ...fluidValues,
      }),
    ),
  ),
  checklistRun: v.optional(
    v.object({
      sessionUuid: v.string(),
      checklistUuid: v.string(),
      checklistVersion: v.number(),
      checklistName: v.string(),
      startedAt: v.string(),
      metersVerifiedAt: v.string(),
      preflight: v.object({
        hobbs: v.number(),
        tach: v.number(),
        cyclic: v.optional(v.number()),
        flightTimeLog: v.optional(v.number()),
      }),
      checked: v.array(v.string()),
      skipped: v.array(v.string()),
      totalChecks: v.number(),
    }),
  ),
  engineStarts: v.optional(
    v.array(
      v.object({
        engine: engine,
        durationSeconds: v.optional(v.number()),
        maxEgtC: v.optional(v.number()),
      }),
    ),
  ),
  landingSurface: v.optional(
    v.union(v.literal("sea"), v.literal("land"), v.null()),
  ),
  flightPlanUuid: v.optional(v.string()),
  aircraftUuid: v.string(),
  pilotId: v.string(),
  copilotId: v.optional(v.string()),
  startTime: v.string(),
  hobbsOn: v.optional(v.number()),
  tachOn: v.optional(v.number()),
  cyclicHobbsOn: v.optional(v.number()),
  flightTimeLogOn: v.optional(v.number()),
  landings: v.number(),
  cycles: v.number(),
  origin: v.string(),
  destination: v.string(),
  // Text, so an install's own flight types fit. Forward-only: once one is
  // stored, a schema with the old fixed labels refuses to deploy.
  operation: v.string(),
  flightRules: v.union(v.literal("VFR"), v.literal("IFR")),
  remarks: v.string(),
  discrepancy: v.string(),
};

/**
 * An offline outbox entry: a flight or a problem report (discrepancy), each
 * stamped with its author and the Flight Program it was recorded in.
 */
export const operationValidator = v.union(
  v.object({
    programUuid: v.optional(v.string()),
    kind: v.literal("flight"),
    uuid: v.string(),
    authorId: v.string(),
    baseVersion: v.number(),
    input: v.object(flightFields),
    dispatchOverrideReason: v.optional(v.string()),
    imported: v.optional(v.boolean()),
  }),
  v.object({
    programUuid: v.optional(v.string()),
    kind: v.literal("discrepancy"),
    uuid: v.string(),
    authorId: v.string(),
    aircraftUuid: v.string(),
    flightUuid: v.optional(v.string()),
    description: v.string(),
    grounding: v.optional(v.boolean()),
  }),
);

/**
 * Who dispatched a grounded aircraft anyway, when and why, with the grounding
 * reasons at that moment; kept with the flight. `items` is optional so
 * overrides recorded before it was kept still validate.
 */
export const dispatchOverrideValidator = v.object({
  by: v.string(),
  name: v.string(),
  reason: v.string(),
  at: v.number(),
  items: v.optional(
    v.array(
      v.object({
        kind: v.union(
          v.literal("profile"),
          v.literal("inspection"),
          v.literal("ad"),
          v.literal("component"),
          v.literal("discrepancy"),
          v.literal("deferral"),
          v.literal("setup"),
        ),
        label: v.string(),
        entityUuid: v.string(),
      }),
    ),
  ),
});

/**
 * A discrepancy deferral: under an MEL item and category, or under 14 CFR
 * 91.213(d), which requires a determination that the inoperative equipment is
 * not a hazard (`notHazard`). `foundOn` is optional because deferrals
 * recorded before the found date was asked lack it.
 */
export const deferralValidator = v.union(
  v.object({
    type: v.literal("mel"),
    melItem: v.string(),
    category: v.union(
      v.literal("A"),
      v.literal("B"),
      v.literal("C"),
      v.literal("D"),
    ),
    days: v.optional(v.number()),
    placard,
    foundOn: v.optional(v.string()),
    deferredOn: v.string(),
    deferredAt: v.number(),
    deferredBy: v.string(),
    deferredByName: v.string(),
    expiresOn: v.optional(v.string()),
  }),
  v.object({
    type: v.literal("91.213d"),
    placard,
    notHazard: v.literal(true),
    foundOn: v.optional(v.string()),
    deferredOn: v.string(),
    deferredAt: v.number(),
    deferredBy: v.string(),
    deferredByName: v.string(),
    expiresOn: v.optional(v.string()),
  }),
);

/**
 * What a parts request is for, as requestSourceSchema
 * (src/domain/partsRequests.ts) describes it: a record's request list pages
 * by it.
 */
export const requestSourceValidator = v.object({
  kind: v.union(
    v.literal("stock"),
    v.literal("discrepancy"),
    v.literal("inspection"),
    v.literal("airworthiness"),
    v.literal("workTask"),
    v.literal("jobCard"),
    v.literal("componentRequirement"),
    v.literal("component"),
  ),
  uuid: v.string(),
  workOrderUuid: v.string(),
});

/**
 * Fields of one version of an install-wide setting, as `SettingVersion`
 * (src/domain/settingVersions.ts). The payload is the setting's JSON, read by
 * its zod schema: a setting that gains a field never changes this validator,
 * so a rollback deploy is never refused over a newer version's field.
 */
export const settingVersionFields = {
  version: v.number(),
  savedAt: v.number(),
  savedBy: v.union(v.id("users"), v.literal("system")),
  reason: v.optional(v.string()),
  payload: v.string(),
};

/** A flight-tracking provider (src/domain/trackingTypes.ts). */
export const trackingProvider = v.union(
  v.literal("flightaware"),
  v.literal("airnav"),
  v.literal("flightradar24"),
);

/** A cached aircraft position, as TrackingPosition. */
export const trackingPositionValidator = v.object({
  aircraftUuid: v.string(),
  latitude: v.number(),
  longitude: v.number(),
  altitudeFt: v.optional(v.number()),
  groundSpeedKt: v.optional(v.number()),
  headingDeg: v.optional(v.number()),
  reportedAt: v.string(),
  provider: trackingProvider,
  fetchedAt: v.number(),
});

/** One leg of a stored route, as TrackedLeg. */
export const trackedLegValidator = v.object({
  providerFlightId: v.string(),
  departedAt: v.optional(v.string()),
  arrivedAt: v.optional(v.string()),
  from: v.optional(v.string()),
  to: v.optional(v.string()),
  points: v.array(
    v.object({
      latitude: v.number(),
      longitude: v.number(),
      altitudeFt: v.optional(v.number()),
      at: v.string(),
    }),
  ),
});

const trackingPrices = v.object({
  unit: v.union(v.literal("usd"), v.literal("credits")),
  position: v.number(),
  flights: v.number(),
  track: v.number(),
  usdPerCredit: v.optional(v.number()),
});

/** The tracking settings, as StoredTrackingSettings; trackingSettingsSchema
 * checks their limits. The cap is optional because rows and forms from before
 * it was settable lack it (completeTrackingSettings fills it in). */
export const trackingSettingsValidator = v.object({
  enabled: v.boolean(),
  provider: trackingProvider,
  monthlyBudget: v.number(),
  monthlyCapUsd: v.optional(v.number()),
  prices: v.object({
    flightaware: trackingPrices,
    airnav: trackingPrices,
    // Optional: rows saved before Flightradar24 was offered lack it, and
    // completeTrackingSettings fills in its list prices.
    flightradar24: v.optional(trackingPrices),
  }),
  version: v.number(),
});

/** An Ask AI provider (src/domain/assistantProviders.ts). */
export const assistantProvider = v.union(
  v.literal("anthropic"),
  v.literal("openai"),
  v.literal("groq"),
  v.literal("openrouter"),
  v.literal("gemini"),
  v.literal("mistral"),
  v.literal("deepseek"),
  v.literal("xai"),
  v.literal("other"),
);

/** The Ask AI settings, as AssistantSettings; assistantSettingsSchema checks
 * their limits. */
export const assistantSettingsValidator = v.object({
  enabled: v.boolean(),
  provider: assistantProvider,
  model: v.string(),
  baseUrl: v.string(),
  monthlyCapUsd: v.number(),
  inputUsdPerMillion: v.number(),
  outputUsdPerMillion: v.number(),
  version: v.number(),
});
