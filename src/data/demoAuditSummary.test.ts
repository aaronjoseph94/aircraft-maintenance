/**
 * Responsibility: Pins that the demo's change summary refuses a period it
 *   cannot read, with the server's messages, instead of summarizing nothing.
 * Layer: Test. Vitest suite over fake-indexeddb; never shipped in the build.
 * Dependencies: src/data/store.ts, src/data/local.ts, src/data/demo.ts.
 */
import "fake-indexeddb/auto";
import { afterEach, expect, it, vi } from "vitest";
import { saveSnapshot } from "./local";
import { demoSnapshot } from "./demo";

afterEach(() => {
  vi.unstubAllGlobals();
});

it("refuses a reversed or undated summary period in the demo, as the server does", async () => {
  vi.stubGlobal("navigator", { onLine: true });
  const namespace = "demo-audit-summary-test";
  await saveSnapshot(namespace + ":all", demoSnapshot());
  const { useWorkspace } = await import("./store");
  await useWorkspace.getState().initialize(namespace, true);
  const backend = useWorkspace.getState().backend!;
  await expect(
    backend.auditSummary({ from: "2026-12-31", to: "2026-01-01" }),
  ).rejects.toThrow("Choose a start date on or before the end date.");
  await expect(
    backend.auditSummary({ from: "", to: "2026-01-01" }),
  ).rejects.toThrow("Choose a start and end date.");
  const week = await backend.auditSummary({
    from: "2026-01-01",
    to: "2026-01-07",
  });
  expect(week.summary.period).toMatchObject({
    from: "2026-01-01",
    to: "2026-01-07",
  });
});
