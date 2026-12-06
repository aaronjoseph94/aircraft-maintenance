/**
 * Responsibility: Pins the tone of every due level, inspection status,
 *   discrepancy standing and flight status.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/statusTone.ts.
 */
// @vitest-environment node
import { describe, expect, it } from "vitest";
import { adStatusTone, dueTone, flightTone, standingTone } from "./statusTone";

describe("dueTone", () => {
  it("reads overdue red, due soon gold and unknown grey", () => {
    expect(dueTone("overdue")).toBe("danger");
    expect(dueTone("due-soon")).toBe("warn");
    expect(dueTone("unknown")).toBe("neutral");
  });

  it("reads ok and scheduled grey, keeping green for airworthy", () => {
    expect(dueTone("ok")).toBe("neutral");
    expect(dueTone("scheduled")).toBe("neutral");
  });
});

describe("standingTone", () => {
  it("reads a report red only when it grounds the aircraft", () => {
    expect(standingTone("grounding")).toBe("danger");
    expect(standingTone("expired")).toBe("danger");
    expect(standingTone("open")).toBe("warn");
    expect(standingTone("deferred")).toBe("warn");
    expect(standingTone("resolved")).toBe("good");
  });
});

describe("adStatusTone", () => {
  it("reads an AD needing review purple, apart from one due soon", () => {
    expect(adStatusTone("Overdue")).toBe("danger");
    expect(adStatusTone("Due soon")).toBe("warn");
    expect(adStatusTone("Needs review")).toBe("review");
    expect(adStatusTone("Complied")).toBe("good");
    expect(adStatusTone("Previously Complied With (PCW)")).toBe("good");
  });

  it("reads scheduled, unjudged and settled ADs grey", () => {
    expect(adStatusTone("Scheduled")).toBe("neutral");
    expect(adStatusTone("Due not set")).toBe("neutral");
    expect(adStatusTone("Counter unavailable")).toBe("neutral");
    expect(adStatusTone("Superseded")).toBe("neutral");
    expect(adStatusTone("toString")).toBe("neutral");
  });
});

describe("flightTone", () => {
  it("reads a flight held for review purple", () => {
    expect(flightTone("accepted")).toBe("good");
    expect(flightTone("review")).toBe("review");
    expect(flightTone("rejected")).toBe("neutral");
  });
});
