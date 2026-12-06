/**
 * Responsibility: The read tools Ask AI and MCP share: each tool's name,
 *   description, JSON input schema and run function over a scoped snapshot.
 * Layer: Domain. Pure functions over a Snapshot and a date; no I/O, no clock,
 *   no provider.
 * Dependencies: zod, ./model, ./aircraftStatus, ./dueItems, ./flightReadiness,
 *   ./glossaryTerms, ./helpSections, ./optionLabels, ./workspaceSearch.
 *
 * Read only by construction: a tool gets a snapshot the server has already
 * scoped to the caller (convex/assistantTools.ts) and returns JSON; no tool
 * takes a program, user or role, and none can reach a write. A record the
 * snapshot lacks, whether it does not exist or belongs to another Flight
 * Program, gets the same "not found" answer. Outputs are compact and capped,
 * since every byte is billed.
 */
import { z } from "zod";
import { aircraftStatusLabels, shownAircraftStatus } from "./aircraftStatus";
import { dueItems, type MaintenanceDue } from "./dueItems";
import { flightReadiness } from "./flightReadiness";
import { GLOSSARY, plainDefinition, searchGlossary } from "./glossaryTerms";
import { HELP_SECTIONS } from "./helpSections";
import type { Aircraft, Snapshot } from "./model";
import { optionLabel } from "./optionLabels";
import {
  SEARCH_KINDS,
  SEARCH_KIND_LABELS,
  searchWorkspace,
  type SearchKind,
} from "./workspaceSearch";

/** The most items any tool lists; the total says how many more there were. */
export const TOOL_LIST_LIMIT = 25;
/**
 * The longest record text a tool returns, in characters. Text is clipped to
 * this and otherwise returned as typed: nothing scrubs it, so a contact detail
 * typed into a free-text field reaches the model.
 */
export const TOOL_TEXT_LIMIT = 280;
/**
 * The longest result one tool call may return, in characters of JSON. It
 * bounds what a single call adds to a metered model request and to an MCP
 * response, however many records match.
 */
export const MAX_TOOL_RESULT_CHARS = 20_000;
const TRUNCATED_RESULT = JSON.stringify({
  truncated: true,
  note: "Result too large. Narrow the question.",
});
// Real tool names are under 20 characters; a caller's longer text is cut
// before it is echoed back in an error.
const TOOL_NAME_ECHO_LIMIT = 64;
const HELP_SECTION_LIMIT = 4;
const HELP_TEXT_LIMIT = 1500;
const GLOSSARY_LIMIT = 5;
const STATUS_REASON_LIMIT = 10;
// A fleet row says why in a few words; get_aircraft_status has the longer list.
const LIST_REASON_LIMIT = 3;
const HOUR_DECIMALS = 10;
const HOUR_SECONDS = 3600;
// Words too common to rank help by.
const STOP_WORDS = new Set(
  "the a an and or of to in on for how do i is it can what where who my".split(
    " ",
  ),
);
// One text for every schema refusal: zod's own message echoes a key the
// caller invents, and the model already holds each tool's schema.
const INVALID_INPUT =
  "Invalid input: a field is missing, unknown, out of range or of the wrong type.";
const NO_AIRCRAFT = "No aircraft with that registration in your workspace.";
const NO_WORK_ORDER = "No work order with that number in your workspace.";

/** Any value JSON can carry: what a tool returns. */
export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue | undefined };

/** Whom a tool answers for: their scoped snapshot and records date. */
export interface AssistantViewer {
  snapshot: Snapshot;
  /** The records date, YYYY-MM-DD, that due items are judged on. */
  today: string;
}

/** A tool as a provider or an MCP client lists it. */
export interface AssistantToolSpec {
  name: string;
  description: string;
  /** A JSON Schema object for the input. */
  inputSchema: { [key: string]: unknown };
}

/** A tool's answer: its JSON, or why it could not answer. */
export type AssistantToolResult =
  { ok: true; output: JsonValue } | { ok: false; error: string };

interface ToolDefinition<I> {
  name: string;
  description: string;
  input: z.ZodType<I>;
  run: (viewer: AssistantViewer, input: I) => AssistantToolResult;
}

const registration = z.string().trim().min(1).max(20);

const TOOLS = [
  define({
    name: "search_help",
    description: "Search the app's user guide for how to do something.",
    input: z.strictObject({ query: z.string().trim().min(2).max(200) }),
    run: (_viewer, { query }) => ok(searchHelp(query)),
  }),
  define({
    name: "list_aircraft",
    description: `List up to ${TOOL_LIST_LIMIT} of the aircraft the user can see in the active Flight Program, any that is not OK to fly first. Each has its status (airworthy, due soon, grounded or setup incomplete), whether it is OK to fly, and the first reasons.`,
    input: z.strictObject({}),
    run: (viewer) => ok(listAircraft(viewer)),
  }),
  define({
    name: "get_aircraft_status",
    description:
      "One aircraft's status with every reason, its open problem reports and its overdue and due-soon items.",
    input: z.strictObject({ registration }),
    run: aircraftStatusOf,
  }),
  define({
    name: "list_due_items",
    description:
      "Inspections, component limits and ADs that are overdue or due soon, for one aircraft or the whole program.",
    input: z.strictObject({
      registration: registration.optional(),
      level: z.enum(["overdue", "due-soon"]).optional(),
    }),
    run: listDue,
  }),
  define({
    name: "search_records",
    description:
      "Find records by words they contain: aircraft, work orders, job cards, problem reports, inspections, ADs, components, stock and manuals.",
    input: z.strictObject({
      query: z.string().trim().min(2).max(200),
      kinds: z.array(z.enum(SEARCH_KINDS)).max(SEARCH_KINDS.length).optional(),
    }),
    run: (viewer, { query, kinds }) =>
      ok(capped(findRecords(viewer.snapshot, query, kinds))),
  }),
  define({
    name: "get_work_order",
    description:
      "One work order by its number (such as WO-2026-0001): status, dates, scope and work items. Covers open and recently completed orders.",
    input: z.strictObject({ number: z.string().trim().min(1).max(40) }),
    run: workOrderOf,
  }),
  define({
    name: "list_stock",
    description:
      "Parts and supplies in inventory with quantity, minimum and location; optionally only items at or below their minimum, or matching words.",
    input: z.strictObject({
      query: z.string().trim().max(200).optional(),
      lowOnly: z.boolean().optional(),
    }),
    run: (viewer, input) => ok(capped(listStock(viewer.snapshot, input))),
  }),
];

/**
 * Every tool's name, description and JSON input schema, in a fixed order so
 * a provider's prompt cache sees the same list each time.
 */
export function assistantToolSpecs(): AssistantToolSpec[] {
  return TOOLS.map((t) => {
    const { $schema: _schema, ...inputSchema } = z.toJSONSchema(t.input);
    return { name: t.name, description: t.description, inputSchema };
  });
}

/**
 * Keeps one tool's JSON within what a single call may add to a metered
 * request or an MCP response.
 *
 * @param json - A tool's result as JSON text.
 * @returns The text itself when it holds at most MAX_TOOL_RESULT_CHARS
 *   characters (UTF-16 units); otherwise the JSON object
 *   `{"truncated":true,"note":"Result too large. Narrow the question."}`.
 */
export function clipToolResult(json: string): string {
  return json.length > MAX_TOOL_RESULT_CHARS ? TRUNCATED_RESULT : json;
}

/**
 * Runs one tool for a viewer. Never throws for a bad call: the model gets
 * the reason back and can correct itself.
 *
 * @param viewer - The viewer's scoped snapshot and records date.
 * @param name - The tool's name.
 * @param input - The input as the model sent it, already parsed from JSON.
 * @returns The tool's output; or an error for an unknown tool ("Unknown
 *   tool: <name>.", the name cut at 64 characters), an input its schema
 *   refuses (the one fixed text INVALID_INPUT, which repeats nothing the
 *   caller sent), or a record the viewer cannot see, worded as if it did not
 *   exist.
 */
export function runAssistantTool(
  viewer: AssistantViewer,
  name: string,
  input: unknown,
): AssistantToolResult {
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool)
    return {
      ok: false,
      error: `Unknown tool: ${clip(name, TOOL_NAME_ECHO_LIMIT)}.`,
    };
  return tool.run(viewer, input);
}

// Parses before running, so each tool's run sees its own input type.
function define<I>(tool: ToolDefinition<I>) {
  return {
    name: tool.name,
    description: tool.description,
    input: tool.input,
    run: (viewer: AssistantViewer, raw: unknown): AssistantToolResult => {
      const parsed = tool.input.safeParse(raw);
      if (!parsed.success) return { ok: false, error: INVALID_INPUT };
      return tool.run(viewer, parsed.data);
    },
  };
}

function ok(output: JsonValue): AssistantToolResult {
  return { ok: true, output };
}

function capped<T extends JsonValue>(items: T[]) {
  return { total: items.length, items: items.slice(0, TOOL_LIST_LIMIT) };
}

function clip(text: string | undefined, limit = TOOL_TEXT_LIMIT): string {
  const value = (text ?? "").trim();
  return value.length > limit ? `${value.slice(0, limit - 1)}…` : value;
}

function findRecords(
  s: Snapshot,
  query: string,
  kinds: readonly SearchKind[] | undefined,
) {
  return searchWorkspace(s, query, kinds, Infinity).map((hit) => ({
    kind: SEARCH_KIND_LABELS[hit.kind],
    title: clip(hit.title),
    detail: clip(hit.detail),
  }));
}

function searchHelp(query: string) {
  const words = query
    .toLowerCase()
    .split(/\W+/)
    .filter((w) => w.length > 1 && !STOP_WORDS.has(w));
  const scored = HELP_SECTIONS.map((section) => ({
    section,
    score: helpScore(section, words),
  })).filter((s) => s.score > 0);
  scored.sort((a, b) => b.score - a.score);
  return {
    sections: scored.slice(0, HELP_SECTION_LIMIT).map(({ section }) => ({
      page: section.page,
      heading: section.heading,
      link: `docs/wiki/${section.file}#${section.anchor}`,
      text: clip(section.text, HELP_TEXT_LIMIT),
    })),
    glossary: glossaryFor(query, words).map((e) => ({
      term: e.term,
      definition: clip(plainDefinition(e.definition), HELP_TEXT_LIMIT),
    })),
  };
}

// Terms the question names as whole words come first ("AD" but not "read"),
// then those whose text holds its words.
function glossaryFor(query: string, words: string[]) {
  const asked = asWords(query);
  const named = GLOSSARY.filter((e) =>
    [e.term, e.longForm].some((t) => t && asked.includes(asWords(t))),
  );
  const mentioned = words.length ? searchGlossary(words.join(" ")) : [];
  return [...new Set([...named, ...mentioned])].slice(0, GLOSSARY_LIMIT);
}

function asWords(text: string): string {
  return ` ${text
    .toLowerCase()
    .replace(/[^a-z0-9&]+/g, " ")
    .trim()} `;
}

// A heading or page title naming a word counts three times a mention.
function helpScore(
  section: (typeof HELP_SECTIONS)[number],
  words: string[],
): number {
  const title = `${section.page} ${section.heading}`.toLowerCase();
  const text = section.text.toLowerCase();
  return words.reduce(
    (score, w) =>
      score + (title.includes(w) ? 3 : 0) + (text.includes(w) ? 1 : 0),
    0,
  );
}

// Aircraft that are not OK to fly come first, as on the Overview, so the
// list limit never hides one.
function listAircraft({ snapshot, today }: AssistantViewer) {
  const rows = snapshot.aircraft.map((a) => {
    const status = shownAircraftStatus(snapshot, a.uuid, today);
    return {
      registration: clip(a.registration),
      makeAndModel: clip(`${a.make} ${a.model}`),
      status: aircraftStatusLabels[status.level],
      okToFly: flightReadiness(status).ok,
      reasons: status.reasons
        .slice(0, LIST_REASON_LIMIT)
        .map((r) => clip(r.label)),
    };
  });
  rows.sort((a, b) => Number(a.okToFly) - Number(b.okToFly));
  const { total, items } = capped(rows);
  return { total, aircraft: items };
}

function aircraftStatusOf(
  viewer: AssistantViewer,
  input: { registration: string },
): AssistantToolResult {
  const { snapshot, today } = viewer;
  const aircraft = findAircraft(snapshot, input.registration);
  if (!aircraft) return { ok: false, error: NO_AIRCRAFT };
  const status = shownAircraftStatus(snapshot, aircraft.uuid, today);
  const open = snapshot.discrepancies.filter(
    (d) => d.aircraftUuid === aircraft.uuid && d.status === "open",
  );
  return ok({
    registration: clip(aircraft.registration),
    status: aircraftStatusLabels[status.level],
    okToFly: flightReadiness(status).ok,
    reasons: status.reasons
      .slice(0, STATUS_REASON_LIMIT)
      .map((r) => ({ kind: r.kind, label: clip(r.label) })),
    openProblemReports: capped(
      open.map((d) => ({
        description: clip(d.description),
        grounding: Boolean(d.grounding),
        deferred: Boolean(d.deferral),
      })),
    ),
    dueItems: capped(dueRows(viewer, aircraft.uuid)),
  });
}

function listDue(
  viewer: AssistantViewer,
  input: { registration?: string; level?: "overdue" | "due-soon" },
): AssistantToolResult {
  const aircraft = input.registration
    ? findAircraft(viewer.snapshot, input.registration)
    : undefined;
  if (input.registration && !aircraft) return { ok: false, error: NO_AIRCRAFT };
  const rows = dueRows(viewer, aircraft?.uuid);
  return ok(
    capped(rows.filter((r) => !input.level || r.level === input.level)),
  );
}

// Overdue first, then due soon; items that are fine or unknown are left out.
function dueRows({ snapshot, today }: AssistantViewer, aircraftUuid?: string) {
  const items = dueItems(snapshot, aircraftUuid, today).filter(
    (i) => i.level === "overdue" || i.level === "due-soon",
  );
  items.sort(
    (a, b) => Number(b.level === "overdue") - Number(a.level === "overdue"),
  );
  return items.map(dueRow);
}

function dueRow(item: MaintenanceDue) {
  const base = {
    level: item.level,
    aircraft: clip(item.aircraft?.registration),
  };
  if (item.kind === "inspection")
    return {
      ...base,
      kind: "inspection",
      item: clip(`${item.inspection.reference} ${item.inspection.description}`),
      hoursRemaining: roundHours(item.due?.hoursRemaining),
      daysRemaining: item.due?.daysRemaining,
      cyclesRemaining: item.due?.cyclesRemaining,
    };
  if (item.kind === "componentRequirement")
    return {
      ...base,
      kind: "component limit",
      item: clip(
        `${item.component.componentType}: ${item.requirement.description}`,
      ),
      status: clip(item.due?.status),
      hoursRemaining: roundHours(secondsToHours(item.due?.seconds)),
      daysRemaining: item.due?.days,
      cyclesRemaining: item.due?.cycles,
    };
  return {
    ...base,
    kind: "AD",
    item: clip(`${item.ad.source.number} ${item.ad.source.subject}`),
    status: clip(item.status),
  };
}

function secondsToHours(seconds: number | undefined) {
  return seconds === undefined ? undefined : seconds / HOUR_SECONDS;
}

function roundHours(hours: number | undefined) {
  return hours === undefined
    ? undefined
    : Math.round(hours * HOUR_DECIMALS) / HOUR_DECIMALS;
}

function findAircraft(s: Snapshot, wanted: string): Aircraft | undefined {
  const key = wanted.trim().toUpperCase();
  return s.aircraft.find((a) => a.registration.toUpperCase() === key);
}

function workOrderOf(
  { snapshot }: AssistantViewer,
  input: { number: string },
): AssistantToolResult {
  const key = input.number.trim().toUpperCase();
  const order = (snapshot.workOrders ?? []).find(
    (o) => o.number.toUpperCase() === key,
  );
  if (!order) return { ok: false, error: NO_WORK_ORDER };
  return ok({
    number: clip(order.number),
    aircraft: clip(order.aircraft.registration),
    status: optionLabel(order.status),
    priority: optionLabel(order.priority),
    dateOpened: clip(order.dateOpened),
    completionDate: clip(order.completionDate),
    supervisor: clip(order.supervisor),
    scope: clip(order.scope),
    workItems: capped(
      order.tasks.map((t) => ({
        description: clip(t.description),
        status: optionLabel(t.status),
      })),
    ),
  });
}

function listStock(s: Snapshot, input: { query?: string; lowOnly?: boolean }) {
  const records = s.management ?? [];
  const locations = new Map(
    records.flatMap((r) => (r.kind === "location" ? [[r.uuid, r.name]] : [])),
  );
  const words = (input.query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  return records.flatMap((r) => {
    if (r.kind !== "stock") return [];
    const text =
      `${r.partNumber} ${r.description} ${r.alternates}`.toLowerCase();
    if (!words.every((w) => text.includes(w))) return [];
    if (input.lowOnly && r.quantity > r.minimum) return [];
    return [
      {
        partNumber: clip(r.partNumber),
        description: clip(r.description),
        quantity: r.quantity,
        minimum: r.minimum,
        location: clip(locations.get(r.locationUuid)),
      },
    ];
  });
}
