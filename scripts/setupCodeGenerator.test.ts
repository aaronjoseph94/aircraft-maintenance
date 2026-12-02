/**
 * Responsibility: Pins the customer's setup-code page: it makes the code and
 *   fingerprint the app accepts, one code per visit, and can neither send
 *   anything anywhere nor keep the code in a URL, storage or a log.
 * Layer: Test. Runs the page's inline script in node:vm against a fake page
 *   and Node's Web Crypto; reads the page as text.
 * Dependencies: vitest, node:crypto, node:fs, node:path, node:vm,
 *   docs/guide/setup-code.html, src/domain/setupCode.ts.
 *
 * @vitest-environment node
 */
import { createHash, webcrypto } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import {
  fingerprintOf,
  generateSetupCode,
  normalizeSetupCode,
  setupCodeHashes,
} from "../src/domain/setupCode";

const PAGE = readFileSync(
  path.join(__dirname, "../docs/guide/setup-code.html"),
  "utf8",
);
const SCRIPTS = inlineBlocks("script");
const STYLES = inlineBlocks("style");
const SCRIPT = SCRIPTS[0] ?? "";
const PAGE_IDS = new Set(
  [...PAGE.matchAll(/\bid="([^"]+)"/g)].map(([, id]) => id),
);
const ASCENDING_BYTES = Uint8Array.from({ length: 16 }, (_, i) => i);
const BYTE_SOURCES = [
  ASCENDING_BYTES,
  new Uint8Array(16).fill(255),
  Uint8Array.from({ length: 16 }, (_, i) => (i * 37 + 11) % 256),
];

interface FakeElement {
  textContent: string;
  hidden: boolean;
  disabled: boolean;
  addEventListener(type: string, listener: () => unknown): void;
  /** Runs the click listeners, as a browser does unless disabled. */
  click(): Promise<void>;
}

interface PageOptions {
  readonly bytes?: Uint8Array;
  readonly subtle?: Pick<SubtleCrypto, "digest">;
  readonly writeText?: (text: string) => Promise<void>;
}

describe("the setup-code page", () => {
  it("makes a code whose fingerprint the app accepts", async () => {
    for (const bytes of BYTE_SOURCES) {
      const page = openPage({ bytes });
      await page.element("make").click();
      const code = page.element("code").textContent;
      expect(code).toBe(generateSetupCode(() => bytes));
      expect(page.element("fingerprint").textContent).toBe(
        await fingerprintOfCode(code),
      );
      expect(page.element("result").hidden).toBe(false);
    }
    const page = openPage({ bytes: ASCENDING_BYTES });
    await page.element("make").click();
    expect(page.element("code").textContent).toBe(
      "000G4-0R40M-30E20-9185G-R38E1",
    );
  });

  it("makes one code per visit: a second press makes no new code", async () => {
    const page = openPage();
    await page.element("make").click();
    await page.element("make").click();
    expect(page.randomCalls()).toBe(1);
    expect(page.element("make").hidden).toBe(true);
  });

  it("copies exactly the code and the fingerprint it shows", async () => {
    const page = openPage();
    await page.element("make").click();
    await page.element("copy-code").click();
    await page.element("copy-fingerprint").click();
    expect(page.copied).toEqual([
      page.element("code").textContent,
      page.element("fingerprint").textContent,
    ]);
    expect(page.element("code-status").textContent).toBe("Copied.");
    expect(page.element("fingerprint-status").textContent).toBe("Copied.");
  });

  it("asks for a manual copy when the browser blocks the clipboard", async () => {
    const page = openPage({
      writeText: () => Promise.reject(new Error("NotAllowedError")),
    });
    await page.element("make").click();
    await page.element("copy-code").click();
    expect(page.element("code-status").textContent).toBe(
      "This browser blocked copying. Select the text and copy it yourself.",
    );
  });

  it("says when the browser cannot make a code, and makes none", async () => {
    const page = openPage({ subtle: undefined });
    expect(page.element("unsupported").hidden).toBe(false);
    expect(page.element("make").disabled).toBe(true);
    await page.element("make").click();
    expect(page.randomCalls()).toBe(0);
  });

  it("shows the problem, and no code, when hashing fails", async () => {
    const page = openPage({
      subtle: { digest: () => Promise.reject(new Error("OperationError")) },
    });
    await page.element("make").click();
    expect(page.element("unsupported").hidden).toBe(false);
    expect(page.element("result").hidden).toBe(true);
    expect(page.element("code").textContent).toBe("");
  });

  it("looks up only elements the page has", () => {
    const looked = [...SCRIPT.matchAll(/element\("([^"]+)"\)/g)].map(
      ([, id]) => id,
    );
    expect(looked.length).toBeGreaterThan(0);
    for (const id of looked) expect(PAGE_IDS).toContain(id);
  });

  it('says "Nothing leaves this page."', () => {
    expect(PAGE).toContain("Nothing leaves this page.");
  });
});

describe("what the page can reach", () => {
  it("makes no network request", () => {
    for (const call of [
      "fetch(",
      "XMLHttpRequest",
      "WebSocket",
      "EventSource",
      "sendBeacon",
      "import(",
    ])
      expect(SCRIPT).not.toContain(call);
    for (const markup of ["<link", "<img", "<iframe", "<form", "<object"])
      expect(PAGE).not.toContain(markup);
    expect(PAGE).not.toMatch(/\b(src|href|action)\s*=/i);
  });

  it("forbids every request in its content security policy", () => {
    expect(SCRIPTS).toHaveLength(1);
    expect(STYLES).toHaveLength(1);
    const policy =
      /<meta http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(PAGE);
    expect(policy?.[1]).toBe(
      [
        "default-src 'none'",
        `script-src 'sha256-${sha256(SCRIPT)}'`,
        `style-src 'sha256-${sha256(STYLES[0] ?? "")}'`,
        "base-uri 'none'",
        "form-action 'none'",
      ].join("; "),
    );
    // A policy in a meta element covers only what the page parses after it.
    const policyAt = PAGE.indexOf("Content-Security-Policy");
    expect(policyAt).toBeLessThan(PAGE.indexOf("<style"));
    expect(policyAt).toBeLessThan(PAGE.indexOf("<script"));
  });

  it("keeps the code out of URLs, storage and logs", () => {
    for (const reach of [
      "localStorage",
      "sessionStorage",
      "indexedDB",
      "cookie",
      "location",
      "history",
      "console",
      "caches",
      "postMessage",
      "innerHTML",
    ])
      expect(SCRIPT).not.toContain(reach);
    // A field's value can be kept in the browser's form history.
    for (const field of ["<input", "<textarea", "contenteditable"])
      expect(PAGE).not.toContain(field);
  });
});

function inlineBlocks(tag: string): string[] {
  const block = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "g");
  return [...PAGE.matchAll(block)].map(([, body]) => body);
}

function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("base64");
}

async function fingerprintOfCode(code: string): Promise<string> {
  const normalized = normalizeSetupCode(code);
  if (normalized === null) throw new Error(`The page showed no code: ${code}`);
  return fingerprintOf(await setupCodeHashes(normalized));
}

function openPage(options: PageOptions = {}) {
  const { bytes = ASCENDING_BYTES, writeText } = options;
  // An explicit undefined stands for a browser without Web Crypto's subtle.
  const subtle = "subtle" in options ? options.subtle : webcrypto.subtle;
  const elements = new Map<string, FakeElement>();
  const copied: string[] = [];
  let randomCalls = 0;
  const getElementById = (id: string) => {
    if (!PAGE_IDS.has(id)) return null;
    if (!elements.has(id)) elements.set(id, fakeElement(startsHidden(id)));
    return elements.get(id);
  };
  vm.runInNewContext(SCRIPT, {
    document: { getElementById },
    crypto: {
      getRandomValues: (array: Uint8Array) => {
        randomCalls += 1;
        array.set(bytes);
        return array;
      },
      subtle,
    },
    navigator: {
      clipboard: {
        writeText:
          writeText ??
          (async (text: string) => {
            copied.push(text);
          }),
      },
    },
    TextEncoder,
    btoa,
  });
  const element = (id: string): FakeElement => {
    const found = getElementById(id);
    if (!found) throw new Error(`The page has no element "${id}".`);
    return found;
  };
  return { element, copied, randomCalls: () => randomCalls };
}

// Whether the element's own tag carries the hidden attribute.
function startsHidden(id: string): boolean {
  const tag = new RegExp(`<[^>]*\\bid="${id}"[^>]*>`).exec(PAGE)?.[0] ?? "";
  return /\shidden[\s/>]/.test(tag);
}

function fakeElement(hidden: boolean): FakeElement {
  const listeners: (() => unknown)[] = [];
  const element: FakeElement = {
    textContent: "",
    hidden,
    disabled: false,
    addEventListener: (type, listener) => {
      if (type === "click") listeners.push(listener);
    },
    click: async () => {
      if (element.disabled) return;
      await Promise.all(listeners.map((listener) => listener()));
    },
  };
  return element;
}
