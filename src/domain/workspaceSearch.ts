/**
 * Responsibility: Finds records in the user's own workspace by what they
 *   type: aircraft, work orders, job cards, problem reports, inspections,
 *   ADs, components, stock and manuals, each with the screen that shows it.
 * Layer: Domain. Pure functions over a Snapshot; no I/O, no React.
 * Dependencies: ./model, ./optionLabels.
 *
 * It reads only the snapshot the caller already holds, which the server has
 * scoped to their permissions, so it works offline and in the demo. The
 * search_records read tool runs the same search on the server over the same
 * scoped snapshot, so it finds only what the person's own search finds.
 */
import type { Snapshot } from "./model";
import { optionLabel } from "./optionLabels";

/** The kinds of record the search finds, in the order results list them. */
export const SEARCH_KINDS = [
  "aircraft",
  "workOrder",
  "jobCard",
  "discrepancy",
  "inspection",
  "ad",
  "component",
  "stock",
  "manual",
] as const;

/** One kind of record the search finds. */
export type SearchKind = (typeof SEARCH_KINDS)[number];

/** The screen a result opens; `item` selects a component or stock item. */
export type SearchLink =
  | {
      to:
        | "/aircraft"
        | "/work-orders"
        | "/task-cards"
        | "/discrepancies"
        | "/inspections"
        | "/airworthiness";
    }
  | { to: "/components" | "/inventory"; item: string }
  | { to: "/manuals/$manualUuid"; manualUuid: string };

/** One record the search found. */
export interface SearchHit {
  kind: SearchKind;
  uuid: string;
  title: string;
  /** A line of context: aircraft, status, part number. */
  detail: string;
  link: SearchLink;
}

/** What a search box shows by kind. */
export const SEARCH_KIND_LABELS: Record<SearchKind, string> = {
  aircraft: "Aircraft",
  workOrder: "Work order",
  jobCard: "Job card",
  discrepancy: "Problem report",
  inspection: "Inspection",
  ad: "AD",
  component: "Component",
  stock: "Stock",
  manual: "Manual",
};

/** The shortest search that runs; one letter matches too much to help. */
export const MIN_SEARCH_LENGTH = 2;
/** How many results a search returns unless asked for fewer. */
export const DEFAULT_SEARCH_LIMIT = 20;

/** A record before matching: what it shows and the text it is found by. */
interface Candidate extends SearchHit {
  text: string;
}

/**
 * The records whose text holds every word of the search, ignoring case.
 *
 * @param s - The caller's snapshot.
 * @param query - What was typed; shorter than MIN_SEARCH_LENGTH finds none.
 * @param kinds - Only these kinds; every kind when absent.
 * @param limit - The most results; pass Infinity for all of them.
 * @returns Records whose title holds the whole search first, then the rest,
 *   each group in SEARCH_KINDS order and then record order.
 */
export function searchWorkspace(
  s: Snapshot,
  query: string,
  kinds: readonly SearchKind[] = SEARCH_KINDS,
  limit = DEFAULT_SEARCH_LIMIT,
): SearchHit[] {
  const phrase = query.trim().toLowerCase();
  if (phrase.length < MIN_SEARCH_LENGTH) return [];
  const words = phrase.split(/\s+/);
  const found = listCandidates(s, kinds).filter((c) =>
    words.every((w) => c.text.includes(w)),
  );
  const inTitle = (c: Candidate) => c.title.toLowerCase().includes(phrase);
  return [...found.filter(inTitle), ...found.filter((c) => !inTitle(c))]
    .slice(0, limit)
    .map(({ text: _text, ...hit }) => hit);
}

function listCandidates(s: Snapshot, kinds: readonly SearchKind[]) {
  const reg = registrations(s);
  const build: Record<SearchKind, () => Candidate[]> = {
    aircraft: () => aircraftCandidates(s),
    workOrder: () => workOrderCandidates(s),
    jobCard: () => jobCardCandidates(s, reg),
    discrepancy: () => discrepancyCandidates(s, reg),
    inspection: () => inspectionCandidates(s, reg),
    ad: () => adCandidates(s, reg),
    component: () => componentCandidates(s, reg),
    stock: () => stockCandidates(s),
    manual: () => manualCandidates(s, reg),
  };
  return SEARCH_KINDS.filter((k) => kinds.includes(k)).flatMap((k) =>
    build[k](),
  );
}

function candidate(
  hit: SearchHit,
  extra: readonly (string | undefined)[] = [],
): Candidate {
  const text = [hit.title, hit.detail, ...extra].join(" ").toLowerCase();
  return { ...hit, text };
}

function registrations(s: Snapshot): (uuid: string | undefined) => string {
  const byUuid = new Map(s.aircraft.map((a) => [a.uuid, a.registration]));
  return (uuid) => (uuid && byUuid.get(uuid)) || "";
}

function aircraftCandidates(s: Snapshot): Candidate[] {
  return s.aircraft.map((a) =>
    candidate(
      {
        kind: "aircraft",
        uuid: a.uuid,
        title: a.registration,
        detail: `${a.make} ${a.model}`.trim(),
        link: { to: "/aircraft" },
      },
      [a.serial],
    ),
  );
}

function workOrderCandidates(s: Snapshot): Candidate[] {
  return (s.workOrders ?? []).map((o) =>
    candidate(
      {
        kind: "workOrder",
        uuid: o.uuid,
        title: `${o.number} ${o.scope}`.trim(),
        detail: `${o.aircraft.registration} · ${optionLabel(o.status)}`,
        link: { to: "/work-orders" },
      },
      [o.supervisor, ...o.tasks.map((t) => t.description)],
    ),
  );
}

function jobCardCandidates(
  s: Snapshot,
  reg: ReturnType<typeof registrations>,
): Candidate[] {
  return (s.taskCards ?? []).map((c) =>
    candidate(
      {
        kind: "jobCard",
        uuid: c.uuid,
        title: `${c.cardNumber} ${c.title}`.trim(),
        detail: `${reg(c.aircraftUuid)} · ${optionLabel(c.status)}`,
        link: { to: "/task-cards" },
      },
      [c.description],
    ),
  );
}

function discrepancyCandidates(
  s: Snapshot,
  reg: ReturnType<typeof registrations>,
): Candidate[] {
  return s.discrepancies.map((d) =>
    candidate(
      {
        kind: "discrepancy",
        uuid: d.uuid,
        title: d.description,
        detail: `${reg(d.aircraftUuid)} · ${optionLabel(d.status)}`,
        link: { to: "/discrepancies" },
      },
      [d.resolution],
    ),
  );
}

function inspectionCandidates(
  s: Snapshot,
  reg: ReturnType<typeof registrations>,
): Candidate[] {
  return s.inspections
    .filter((i) => !i.archived)
    .map((i) =>
      candidate({
        kind: "inspection",
        uuid: i.uuid,
        title: `${i.reference} ${i.description}`.trim(),
        detail: reg(i.aircraftUuid),
        link: { to: "/inspections" },
      }),
    );
}

function adCandidates(
  s: Snapshot,
  reg: ReturnType<typeof registrations>,
): Candidate[] {
  return (s.airworthiness ?? []).map((ad) =>
    candidate({
      kind: "ad",
      uuid: ad.uuid,
      title: `${ad.source.number} ${ad.source.subject}`.trim(),
      detail: `${reg(ad.aircraftUuid)} · ${ad.applicability}`,
      link: { to: "/airworthiness" },
    }),
  );
}

function componentCandidates(
  s: Snapshot,
  reg: ReturnType<typeof registrations>,
): Candidate[] {
  return (s.management ?? []).flatMap((r) =>
    r.kind === "component"
      ? [
          candidate(
            {
              kind: "component",
              uuid: r.uuid,
              title: r.componentType,
              detail: [r.partNumber, r.serial, reg(r.aircraftUuid)]
                .filter(Boolean)
                .join(" · "),
              link: { to: "/components", item: r.uuid },
            },
            [r.manufacturer, r.model],
          ),
        ]
      : [],
  );
}

function stockCandidates(s: Snapshot): Candidate[] {
  return (s.management ?? []).flatMap((r) =>
    r.kind === "stock"
      ? [
          candidate(
            {
              kind: "stock",
              uuid: r.uuid,
              title: `${r.partNumber} ${r.description}`.trim(),
              detail: `Quantity ${r.quantity}`,
              link: { to: "/inventory", item: r.uuid },
            },
            [r.alternates, r.vendor],
          ),
        ]
      : [],
  );
}

function manualCandidates(
  s: Snapshot,
  reg: ReturnType<typeof registrations>,
): Candidate[] {
  return (s.manuals ?? []).map((m) =>
    candidate({
      kind: "manual",
      uuid: m.uuid,
      title: m.title,
      detail: [m.documentNumber, `Rev ${m.revision}`, reg(m.aircraftUuid)]
        .filter(Boolean)
        .join(" · "),
      link: { to: "/manuals/$manualUuid", manualUuid: m.uuid },
    }),
  );
}
