/**
 * Responsibility: Pins the management form readers, the shared fields, the
 *   change-history view and its pager, and the offline refusal of management
 *   commands.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/ManagementShared.tsx, react-dom/server.
 */
// @vitest-environment node
import { createElement as h, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ManagementCommand } from "../domain/management";
import type { AuditEntry } from "../domain/model";
import {
  History,
  HistoryEntries,
  NumberField,
  type RecordHistory,
  num,
  Reason,
  secs,
  today,
  useManagement,
} from "./ManagementShared";

const workspace = vi.hoisted(() => ({
  state: {} as Record<string, unknown>,
  setState: vi.fn(),
}));
vi.mock("../data/store", () => ({
  useWorkspace: Object.assign(() => workspace.state, {
    setState: workspace.setState,
  }),
}));
const audit = vi.hoisted(() => ({
  history: {} as unknown,
  reads: 0,
}));
vi.mock("../data/auditHistory", () => ({
  useAuditHistory: () => {
    audit.reads += 1;
    return audit.history;
  },
}));

const render = (element: ReactElement) => renderToStaticMarkup(element);
const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [key, text] of Object.entries(fields)) data.set(key, text);
  return data;
};
const page = (
  overrides: Partial<
    Pick<RecordHistory, "isDone" | "loading" | "error" | "offline">
  > & { entries?: AuditEntry[] },
): RecordHistory => ({
  entries: [],
  isDone: false,
  loading: false,
  error: "",
  offline: false,
  loadMore: () => {},
  ...overrides,
});
const audited = (uuid: string, over: Partial<AuditEntry> = {}): AuditEntry => ({
  uuid,
  actorId: "u1",
  at: 0,
  action: "record.save",
  entityUuid: "r1",
  ...over,
});

beforeEach(() => {
  workspace.setState.mockReset();
});

describe("form readers", () => {
  it("reads a number field, blank or missing as undefined", () => {
    const data = form({ hours: " 1.5 ", blank: " ", text: "x" });
    expect(num(data, "hours")).toBe(1.5);
    expect(num(data, "blank")).toBeUndefined();
    expect(num(data, "missing")).toBeUndefined();
    expect(num(data, "text")).toBeNaN();
  });

  it("reads hours as seconds and refuses other text", () => {
    expect(secs(form({ h: "12.5" }), "h")).toBe(45_000);
    expect(secs(form({ h: "" }), "h")).toBeUndefined();
    expect(() => secs(form({ h: "1.25" }), "h")).toThrow(
      "Use hours of 0 or more, with at most one decimal place.",
    );
  });

  it("gives today's date as YYYY-MM-DD", () => {
    expect(today()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe("fields", () => {
  it("offers a number of zero or more, in tenths when decimal", () => {
    expect(render(h(NumberField, { name: "n", label: "Cycles" }))).toContain(
      '<input type="number" min="0" step="1" id="_R_0_" name="n"/>',
    );
    const decimal = render(
      h(NumberField, { name: "n", label: "Hours", initial: 3, decimal: true }),
    );
    expect(decimal).toContain('step="0.1"');
    expect(decimal).toContain('value="3"');
  });

  it("requires a reason of at most 2,000 characters", () => {
    expect(render(h(Reason))).toContain(
      '<textarea name="reason" required="" maxLength="2000"',
    );
  });
});

describe("change history", () => {
  const changes = (n: number) =>
    Array.from({ length: n }, (_, i) => audited(`e${i}`, { reason: "Fix" }));
  /** The note the folded summary gives, or "" when it gives none. */
  const folded = (history: RecordHistory) => {
    audit.history = history;
    const html = render(h(History, { uuid: "r1" }));
    return (
      /<span class="record-history-state">([^<]*)<\/span>/.exec(html)?.[1] ?? ""
    );
  };

  it("starts folded, keeps its entries out of the page and reads once on mount", () => {
    audit.history = page({ entries: changes(2), isDone: true });
    audit.reads = 0;
    const html = render(h(History, { uuid: "r1" }));
    expect(html).toContain("Record history");
    expect(html).not.toContain("Record · save");
    expect(html).not.toContain("<details open");
    expect(audit.reads).toBe(1);
  });

  it("tells a changed record from an untouched one while folded", () => {
    expect(folded(page({ entries: changes(3), isDone: true }))).toBe(
      "3 changes",
    );
    expect(folded(page({ isDone: true }))).toBe("No recorded changes");
  });

  it("counts a single change in the singular", () => {
    expect(folded(page({ entries: changes(1), isDone: true }))).toBe(
      "1 change",
    );
  });

  it("says 50+ when older pages remain", () => {
    expect(folded(page({ entries: changes(50), isDone: false }))).toBe(
      "50+ changes",
    );
  });

  it("says nothing while the first page loads, never that there are none", () => {
    expect(folded(page({ loading: true }))).toBe("");
    expect(folded(page({ isDone: false }))).toBe("");
    expect(folded(page({ isDone: true, loading: true }))).toBe("");
  });

  it("holds back an exact count while a newer read is loading", () => {
    expect(
      folded(page({ entries: changes(2), isDone: true, loading: true })),
    ).toBe("2+ changes");
  });

  it("gives a lower bound, not an exact count, when a re-read failed", () => {
    expect(
      folded(
        page({ entries: changes(2), isDone: true, error: "Network down" }),
      ),
    ).toBe("2+ changes");
  });

  it("says the changes could not be loaded after a failed read, not that there are none", () => {
    const failed = folded(page({ error: "Network down" }));
    expect(failed).toBe("Could not load changes");
    expect(failed).not.toContain("No recorded changes");
    audit.history = page({ error: "Network down" });
    expect(render(h(History, { uuid: "r1" }))).not.toContain("Network down");
  });

  it("keeps the count of what loaded when only Load older failed", () => {
    expect(folded(page({ entries: changes(50), error: "Network down" }))).toBe(
      "50+ changes",
    );
  });

  it("offline gives a lower bound, and nothing for an empty local list", () => {
    expect(
      folded(page({ entries: changes(2), isDone: true, offline: true })),
    ).toBe("2+ changes");
    expect(folded(page({ isDone: true, offline: true }))).toBe("");
  });

  it("says when a record has no changes", () => {
    expect(
      render(h(HistoryEntries, { history: page({ isDone: true }) })),
    ).toContain("No recorded changes.");
  });

  // As the Change history screen shows them: the action's label, and the
  // values before and after.
  it("lists each entry with its action's label and the values before and after", () => {
    const history = page({
      entries: [
        audited("e1", {
          reason: "Fix",
          before: '{"serial":"OLD-1"}',
          after: '{"serial":"NEW-2"}',
        }),
        audited("e2", { after: '{"a":1}' }),
      ],
    });
    const html = render(h(HistoryEntries, { history }));
    expect(html).toContain("<strong>Record · save</strong>");
    expect(html).not.toContain("<strong>record.save</strong>");
    expect(html).toContain("<p>Fix</p>");
    expect(html).toMatch(
      /<h4>Before<\/h4><pre>{\n {2}&quot;serial&quot;: &quot;OLD-1&quot;\n}<\/pre>.*<h4>After<\/h4><pre>{\n {2}&quot;serial&quot;: &quot;NEW-2&quot;\n}<\/pre>/s,
    );
    expect(html).toContain("No previous value");
  });

  it("pages with Load older until the last page", () => {
    expect(
      render(h(HistoryEntries, { history: page({ entries: [] }) })),
    ).toContain("Load older");
    expect(
      render(h(HistoryEntries, { history: page({ isDone: true }) })),
    ).toContain("All records loaded");
  });

  it("needs a connection for older entries while offline", () => {
    const history = page({ isDone: true, offline: true });
    const html = render(h(HistoryEntries, { history }));
    expect(html).toContain("Older records need a connection");
    expect(html).not.toContain("All records loaded");
  });
});

describe("useManagement", () => {
  const command = { kind: "noop" } as unknown as ManagementCommand;

  it("refuses a command while offline", async () => {
    workspace.state = { online: false, connected: true, backend: {} };
    const { writable, execute } = useManagement();
    expect(writable).toBe(false);
    await expect(execute(command)).rejects.toThrow(
      "Reconnect to make this change.",
    );
  });

  it("sends a command and shows Change saved.", async () => {
    const manage = vi.fn(async () => {});
    workspace.state = { online: true, connected: true, backend: { manage } };
    await useManagement().execute(command);
    expect(manage).toHaveBeenCalledWith(command);
    expect(workspace.setState).toHaveBeenCalledWith({
      notice: "Change saved.",
    });
  });
});
