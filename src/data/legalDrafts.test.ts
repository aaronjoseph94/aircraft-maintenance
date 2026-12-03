/**
 * Responsibility: Pins how an unpublished legal text is kept on the device.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/data/legalDrafts.ts.
 */
// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  forgetLegalDraft,
  keepLegalDraft,
  legalDraftKey,
  readLegalDraft,
} from "./legalDrafts";

const KEY = "mr-legal:live:test:admin-a:privacyNotice";
const DRAFT = { version: 2, text: "Our notice.", reason: "Wording" };
let storage: Map<string, string>;

beforeEach(() => {
  storage = new Map();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
});

afterEach(() => vi.unstubAllGlobals());

function blockStorage() {
  const blocked = () => {
    throw new Error("Storage is blocked");
  };
  vi.stubGlobal("localStorage", {
    getItem: blocked,
    setItem: blocked,
    removeItem: blocked,
  });
}

describe("legal drafts", () => {
  it("keys a draft by namespace, user and text, under the prefix sign-out clears", () => {
    expect(legalDraftKey("live:test", "admin-a", "privacyNotice")).toBe(KEY);
  });

  it("reads back a kept draft, and nothing once it is forgotten", () => {
    expect(keepLegalDraft(KEY, DRAFT)).toEqual(DRAFT);
    expect(readLegalDraft(KEY)).toEqual(DRAFT);
    forgetLegalDraft(KEY);
    expect(readLegalDraft(KEY)).toBeUndefined();
  });

  it("reads a damaged entry as no draft", () => {
    storage.set(KEY, "{not json");
    expect(readLegalDraft(KEY)).toBeUndefined();
    storage.set(KEY, JSON.stringify({ ...DRAFT, version: -1 }));
    expect(readLegalDraft(KEY)).toBeUndefined();
  });

  it("works on without storage, keeping the draft only in memory", () => {
    blockStorage();
    expect(keepLegalDraft(KEY, DRAFT)).toEqual(DRAFT);
    expect(readLegalDraft(KEY)).toBeUndefined();
    expect(() => forgetLegalDraft(KEY)).not.toThrow();
  });
});
