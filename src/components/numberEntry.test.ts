/**
 * Responsibility: Pins the number field guard: a typed, pasted or dropped
 *   comma or exponent is refused and the field marked invalid; the mark
 *   outlasts later digits and clears only on a decimal point, an emptied
 *   field or a retyped whole value, or when a form lifts it from a field it
 *   rewrote; other inputs are left alone; stopping removes the listeners.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/numberEntry.ts, src/domain/readings.ts.
 *
 * The suite has no DOM, so it stubs the two classes the guard tests events
 * against with minimal fakes; tests/e2e/number-entry.spec.ts runs it in a
 * browser.
 */
// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { DECIMAL_COMMA_MESSAGE, EXPONENT_MESSAGE } from "../domain/readings";
import {
  clearNumberEntryMark,
  guardNumberEntry,
  hasNumberEntryMark,
} from "./numberEntry";

class FakeInput extends EventTarget {
  type = "number";
  value = "";
  validity = { badInput: false };
  dataset: Record<string, string> = {};
  validationMessage = "";
  attributes = new Map<string, string>();
  reportValidity = vi.fn(() => !this.validationMessage);
  setCustomValidity(message: string) {
    this.validationMessage = message;
  }
  setAttribute(name: string, value: string) {
    this.attributes.set(name, value);
  }
  removeAttribute(name: string) {
    this.attributes.delete(name);
  }
}

interface InsertInit {
  data?: string | null;
  dataTransfer?: { getData: (format: string) => string } | null;
}

class FakeInputEvent extends Event {
  data: string | null;
  dataTransfer: InsertInit["dataTransfer"];
  constructor(type: string, init: InsertInit = {}) {
    super(type, { cancelable: true });
    this.data = init.data ?? null;
    this.dataTransfer = init.dataTransfer ?? null;
  }
}

beforeAll(() => {
  vi.stubGlobal("HTMLInputElement", FakeInput);
  vi.stubGlobal("InputEvent", FakeInputEvent);
});
afterAll(() => vi.unstubAllGlobals());

describe("refused text", () => {
  it.each([
    ["a typed comma", { data: "," }, DECIMAL_COMMA_MESSAGE],
    ["a typed exponent", { data: "E" }, EXPONENT_MESSAGE],
    [
      "pasted text with a comma",
      { dataTransfer: paste("2342,5") },
      DECIMAL_COMMA_MESSAGE,
    ],
  ])("refuses %s and marks the field invalid", (_, init, message) => {
    const input = guarded();
    const event = type(input, init);
    expect(event.defaultPrevented).toBe(true);
    expect(input.validationMessage).toBe(message);
    expect(input.attributes.get("aria-invalid")).toBe("true");
    expect(input.reportValidity).toHaveBeenCalledOnce();
  });

  it("lets plain digits through", () => {
    const input = guarded();
    expect(type(input, { data: "7" }).defaultPrevented).toBe(false);
    expect(input.validationMessage).toBe("");
  });
});

describe("the invalid mark", () => {
  it("stays through digits typed after the refused comma", () => {
    const input = guarded();
    input.value = "2342";
    type(input, { data: "," });
    accept(input, "5", "23425");
    expect(input.validationMessage).toBe(DECIMAL_COMMA_MESSAGE);
  });

  it("clears when accepted text replaces the whole value", () => {
    const input = guarded();
    input.value = "1";
    type(input, { data: "," });
    accept(input, "2", "2");
    expect(input.validationMessage).toBe("");
    expect(input.attributes.has("aria-invalid")).toBe(false);
    expect(hasNumberEntryMark(input as unknown as HTMLInputElement)).toBe(
      false,
    );
  });

  it("clears when a whole value is selected and retyped, digit by digit", () => {
    const input = guarded();
    input.value = "1234";
    type(input, { data: "," });
    accept(input, "1", "1");
    expect(input.validationMessage).toBe("");
    accept(input, "2", "12");
    accept(input, "3", "123");
    accept(input, "4", "1234");
    expect(input.validationMessage).toBe("");
  });

  it("clears when a whole value is pasted over a selection", () => {
    const input = guarded();
    input.value = "12";
    type(input, { data: "," });
    const pasted = type(input, { dataTransfer: paste("1234") });
    expect(pasted.defaultPrevented).toBe(false);
    input.value = "1234";
    input.dispatchEvent(new Event("input"));
    expect(input.validationMessage).toBe("");
  });

  it("refuses a pasted 1,234 and keeps the old value marked", () => {
    const input = guarded();
    input.value = "12";
    const pasted = type(input, { dataTransfer: paste("1,234") });
    expect(pasted.defaultPrevented).toBe(true);
    input.dispatchEvent(new Event("input"));
    expect(input.validationMessage).toBe(DECIMAL_COMMA_MESSAGE);
  });

  it("stays when digits follow 12, because they are added, not retyped", () => {
    const input = guarded();
    input.value = "12";
    type(input, { data: "," });
    accept(input, "3", "123");
    expect(input.validationMessage).toBe(DECIMAL_COMMA_MESSAGE);
    accept(input, "3", "1233");
    expect(input.validationMessage).toBe(DECIMAL_COMMA_MESSAGE);
  });

  it("stays when a deletion leaves the browser holding a lone minus sign", () => {
    const input = guarded();
    input.value = "-1";
    type(input, { data: "," });
    // Backspace inserts nothing; the browser reads "-" as bad input.
    type(input, {});
    input.value = "";
    input.validity.badInput = true;
    input.dispatchEvent(new Event("input"));
    expect(input.validationMessage).toBe(DECIMAL_COMMA_MESSAGE);
    expect(hasNumberEntryMark(input as unknown as HTMLInputElement)).toBe(true);
  });

  it("stays when the refused comma was typed in an empty field", () => {
    const input = guarded();
    type(input, { data: "," });
    accept(input, "5", "5");
    expect(input.validationMessage).toBe(DECIMAL_COMMA_MESSAGE);
  });

  it("clears when a decimal point is typed", () => {
    const input = guarded();
    type(input, { data: "," });
    type(input, { data: "." });
    expect(input.validationMessage).toBe("");
    expect(input.attributes.has("aria-invalid")).toBe(false);
    expect(input.dataset).toEqual({});
  });

  it("clears when the field is emptied, but not while the browser holds bad input", () => {
    const input = guarded();
    type(input, { data: "," });
    input.validity.badInput = true;
    input.dispatchEvent(new Event("input"));
    expect(input.validationMessage).toBe(DECIMAL_COMMA_MESSAGE);
    input.validity.badInput = false;
    input.dispatchEvent(new Event("input"));
    expect(input.validationMessage).toBe("");
  });

  it("leaves a message the field set itself when no mark was made", () => {
    const input = guarded();
    input.setCustomValidity("Required.");
    type(input, { data: "." });
    expect(input.validationMessage).toBe("Required.");
  });
});

describe("a form reading and lifting the mark", () => {
  const asInput = (input: FakeInput) => input as unknown as HTMLInputElement;

  it("reports a mark from the refusal until something clears it", () => {
    const input = guarded();
    expect(hasNumberEntryMark(asInput(input))).toBe(false);
    type(input, { data: "," });
    expect(hasNumberEntryMark(asInput(input))).toBe(true);
    type(input, { data: "5" });
    expect(hasNumberEntryMark(asInput(input))).toBe(true);
    type(input, { data: "." });
    expect(hasNumberEntryMark(asInput(input))).toBe(false);
  });

  it("lifts the whole mark, so Save is no longer blocked by it", () => {
    const input = guarded();
    type(input, { data: "," });
    clearNumberEntryMark(asInput(input));
    expect(hasNumberEntryMark(asInput(input))).toBe(false);
    expect(input.validationMessage).toBe("");
    expect(input.attributes.has("aria-invalid")).toBe(false);
    expect(input.dataset).toEqual({});
  });

  it("lets the guard mark the field again after a lift", () => {
    const input = guarded();
    type(input, { data: "," });
    clearNumberEntryMark(asInput(input));
    type(input, { data: "E" });
    expect(input.validationMessage).toBe(EXPONENT_MESSAGE);
    expect(hasNumberEntryMark(asInput(input))).toBe(true);
  });

  it("lifts nothing from a field that has no mark", () => {
    const input = guarded();
    input.setCustomValidity("Required.");
    input.setAttribute("aria-invalid", "true");
    clearNumberEntryMark(asInput(input));
    expect(input.validationMessage).toBe("Required.");
    expect(input.attributes.get("aria-invalid")).toBe("true");
  });
});

it("leaves inputs that are not number fields alone", () => {
  const input = guarded();
  input.type = "text";
  expect(type(input, { data: "," }).defaultPrevented).toBe(false);
});

it("stops watching by removing exactly the listeners it added", () => {
  // Node's EventTarget keeps a listener added with capture `true` when it is
  // removed the same way, unlike browsers, so the calls are compared instead.
  const input = new FakeInput();
  const added = vi.spyOn(input, "addEventListener");
  const removed = vi.spyOn(input, "removeEventListener");
  const stop = guardNumberEntry(input as unknown as HTMLElement);
  expect(removed).not.toHaveBeenCalled();
  stop();
  expect(added.mock.calls.map(([t]) => t)).toEqual(["beforeinput", "input"]);
  expect(removed.mock.calls).toEqual(added.mock.calls);
});

// The guard watches the input itself here: the fakes have no tree for an
// event to travel up to a document.
function guarded(): FakeInput {
  const input = new FakeInput();
  guardNumberEntry(input as unknown as HTMLElement);
  return input;
}

function type(input: FakeInput, init: InsertInit): FakeInputEvent {
  const event = new FakeInputEvent("beforeinput", init);
  input.dispatchEvent(event);
  return event;
}

// Types accepted text and lets the browser apply it, leaving `value`.
function accept(input: FakeInput, data: string, value: string) {
  type(input, { data });
  input.value = value;
  input.dispatchEvent(new Event("input"));
}

function paste(text: string) {
  return { getData: (format: string) => (format === "text/plain" ? text : "") };
}
