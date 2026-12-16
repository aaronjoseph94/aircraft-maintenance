/**
 * Responsibility: Pins what the Ask AI sidebar shows: the top-bar button, the
 *   dialog, search results with the kind above the title, the Ask AI button
 *   and the disclosure beside it only once the server has said Ask AI is on
 *   (or the reason for none), an answer shown as text, the budget note and a
 *   refusal in an alert; that only the Ask AI button can send; and that the
 *   device asks the server whether Ask AI is on only where a question could
 *   be asked, never reads the administrator's settings status, and offers
 *   search only when that call fails. Typing, Enter, focus and Escape need a
 *   browser: tests/e2e/ask-ai.spec.ts covers them.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/AskAI.tsx, askAiOffer.ts, src/data/demo.ts,
 *   tests/fixtures/menuRoles.ts, src/domain/assistantSettings.ts,
 *   react-dom/server.
 *
 * The server render keeps no state, so the sidebar's state is seeded through
 * a mocked useState, told apart by its first value: the open flag is false,
 * the search "", the availability undefined, the reply idle. The availability's
 * setter writes the seed back, so a test sees what a call's answer does. It
 * runs no effects either; a test that needs the sidebar's calls turns them
 * on.
 */
// @vitest-environment node
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { demoSnapshot } from "../data/demo";
import {
  ASSISTANT_OFF_MESSAGE,
  type AssistantAvailability,
} from "../domain/assistantSettings";
import type { Snapshot } from "../domain/model";
import { roleSnapshot } from "../../tests/fixtures/menuRoles";
import { AskAIButton, AskAIHost, AskAIPanel } from "./AskAI";
import type { Reply } from "./askAiFlow";
import { disclosureText } from "./askAiOffer";

const scene = vi.hoisted(() => ({
  open: false,
  query: "",
  reply: { state: "idle" } as Reply,
  availability: undefined as AssistantAvailability | undefined,
  breakpoint: "desktop",
  modal: false,
  runEffects: false,
}));
const workspace = {
  snapshot: demoSnapshot() as Snapshot,
  online: true,
  connected: true,
  demo: false,
  backend: {
    askAssistant: vi.fn(),
    assistantStatus: vi.fn(),
    assistantAvailability: vi.fn(),
  },
};
vi.mock("react", async (original) => {
  const real = await original<typeof import("react")>();
  const seeded = (value: unknown) => [value, () => undefined];
  return {
    ...real,
    useEffect: (effect: () => void) => {
      if (scene.runEffects) effect();
    },
    useState: (initial: unknown) => {
      if (initial === false) return seeded(scene.open);
      if (initial === "") return seeded(scene.query);
      if (initial === undefined)
        return [
          scene.availability,
          (next: AssistantAvailability) => {
            scene.availability = next;
          },
        ];
      if ((initial as Reply | null)?.state === "idle")
        return seeded(scene.reply);
      return real.useState(initial);
    },
  };
});
vi.mock("react-dom", async (original) => ({
  ...(await original<typeof import("react-dom")>()),
  createPortal: (node: ReactNode) => node,
}));
vi.mock("@tanstack/react-router", () => ({
  Link: (props: { to: string; className?: string; children: ReactNode }) =>
    createElement(
      "a",
      { href: props.to, className: props.className },
      props.children,
    ),
}));
vi.mock("./askAiModal", () => ({ useSidebarModal: () => scene.modal }));
vi.mock("./design", async (original) => ({
  ...(await original<typeof import("./design")>()),
  useBreakpoint: () => scene.breakpoint,
}));
vi.mock("../data/store", () => ({
  useWorkspace: Object.assign(
    (select: (w: typeof workspace) => unknown) => select(workspace),
    { getState: () => workspace },
  ),
}));

const PROVIDER_LABEL = "Anthropic";
const UNKNOWN_PROVIDER = "the AI provider your administrator set up";
const UNAVAILABLE =
  "Ask AI needs a connection and a provider key from a system administrator. Search still works.";
const NOT_SET_UP = ASSISTANT_OFF_MESSAGE;
const NOT_FOR_VIEW =
  "Ask AI is not available with your access. Search still works.";
const HOSTILE = "<img src=x onerror=alert(1)>";

// React writes ' and " as entities, so a message is compared as it is sent.
const escaped = (text: string) =>
  text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#x27;");
const panel = () =>
  renderToStaticMarkup(createElement(AskAIPanel, { onClose: () => undefined }));
const askButton = (html: string) =>
  /<button[^>]*>(?:(?!<\/button>).)*Ask AI<\/button>/s.test(html);
const ON: AssistantAvailability = { on: true, provider: "anthropic" };

beforeEach(() => {
  scene.open = false;
  scene.query = "";
  scene.reply = { state: "idle" };
  scene.availability = undefined;
  scene.breakpoint = "desktop";
  scene.modal = false;
  scene.runEffects = false;
  workspace.snapshot = demoSnapshot();
  Object.assign(workspace, { online: true, connected: true, demo: false });
  workspace.backend.assistantStatus.mockReset();
  workspace.backend.assistantAvailability.mockReset();
  workspace.backend.assistantAvailability.mockResolvedValue(ON);
  vi.stubGlobal("document", { body: {} });
});
afterEach(() => vi.unstubAllGlobals());

// The button works through the host that holds the sidebar's state.
const hosted = () =>
  renderToStaticMarkup(
    createElement(AskAIHost, null, createElement(AskAIButton)),
  );

describe("AskAIButton", () => {
  it("is a named button that says whether the sidebar is open", () => {
    const html = hosted();
    expect(html).toMatch(/<button[^>]*type="button"/);
    expect(html).toContain('aria-label="Ask AI"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain("aria-controls");
    expect(html).not.toContain('role="dialog"');
  });

  it("controls the sidebar it has open, a dialog beside the page", () => {
    scene.open = true;
    const html = hosted();
    const controls = html.match(/aria-controls="([^"]+)"/)?.[1];
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain(`<section id="${controls}"`);
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="false"');
  });

  it("is rendered once by the host, however many buttons the bars hold", () => {
    scene.open = true;
    const html = renderToStaticMarkup(
      createElement(
        AskAIHost,
        null,
        createElement(AskAIButton),
        createElement(AskAIButton),
      ),
    );
    expect(html.match(/role="dialog"/g)).toHaveLength(1);
  });

  it("refuses to stand outside a host", () => {
    expect(() => renderToStaticMarkup(createElement(AskAIButton))).toThrow(
      "The Ask AI button must be inside an Ask AI host.",
    );
  });
});

describe("AskAIPanel", () => {
  it.each([
    [false, "beside the page"],
    [true, "over the page"],
  ])("says aria-modal=%s while it is %s", (modal) => {
    scene.modal = modal;
    expect(panel()).toContain(`role="dialog" aria-modal="${modal}"`);
  });

  it("dims the page only where it covers it, outside the dialog and out of reach", () => {
    scene.modal = false;
    expect(panel()).not.toContain("ask-ai-scrim");
    scene.modal = true;
    const html = panel();
    const scrim = html.match(/<div[^>]*ask-ai-scrim[^>]*>/)?.[0];
    expect(scrim).toContain('aria-hidden="true"');
    expect(scrim).not.toMatch(/tabindex|role=/);
    expect(html.indexOf("ask-ai-scrim")).toBeLessThan(html.indexOf("<section"));
    expect(html.slice(html.indexOf("<section"))).not.toContain("ask-ai-scrim");
    expect(html.match(/role="dialog"/g)).toHaveLength(1);
  });

  it("is named by its heading and offers search and close", () => {
    const html = panel();
    const titleId = html.match(/aria-labelledby="([^"]+)"/)?.[1];
    expect(html).toContain(`<h2 id="${titleId}">Ask AI</h2>`);
    expect(html).toContain('aria-label="Search or ask a question"');
    expect(html).toContain('aria-label="Close Ask AI"');
  });

  it("lets only the Ask AI button send: no submit button in the form", () => {
    scene.availability = ON;
    const html = panel();
    expect(html).not.toContain('type="submit"');
    expect(html).toMatch(/<button[^>]*type="button"[^>]*disabled=""[^>]*>/);
  });

  it("enables Ask AI once there is something to ask", () => {
    scene.availability = ON;
    scene.query = "  ";
    expect(panel()).toMatch(/<button[^>]*disabled=""[^>]*>.*Ask AI<\/button>/s);
    scene.query = "Which aircraft are due?";
    expect(panel()).not.toMatch(
      /<button[^>]*disabled=""[^>]*>.*Ask AI<\/button>/s,
    );
  });
});

describe("what the sidebar offers", () => {
  it("names the provider beside the button once Ask AI is on, for an administrator", () => {
    scene.availability = ON;
    const html = panel();
    expect(askButton(html)).toBe(true);
    expect(html).toContain(escaped(disclosureText(PROVIDER_LABEL)));
  });

  it("offers the same to a member who is no administrator", () => {
    workspace.snapshot = roleSnapshot("mechanic");
    scene.availability = ON;
    const html = panel();
    expect(askButton(html)).toBe(true);
    expect(html).toContain(escaped(disclosureText(PROVIDER_LABEL)));
  });

  it("names no address for Other, only that the administrator chose it", () => {
    scene.availability = { on: true, provider: "other" };
    const html = panel();
    expect(askButton(html)).toBe(true);
    expect(html).toContain(escaped(disclosureText(UNKNOWN_PROVIDER)));
  });

  it("offers neither the button nor the disclosure until the server has answered", () => {
    scene.availability = undefined;
    const html = panel();
    expect(askButton(html)).toBe(false);
    expect(html).not.toContain("Ask AI sends your question");
    expect(html).not.toContain(escaped(NOT_SET_UP));
    expect(html).toContain('aria-label="Search or ask a question"');
  });

  it("offers no button in the demo or offline, and says why", () => {
    workspace.demo = true;
    expect(askButton(panel())).toBe(false);
    expect(panel()).toContain(escaped(UNAVAILABLE));
    Object.assign(workspace, { demo: false, online: false });
    expect(askButton(panel())).toBe(false);
    expect(panel()).toContain(escaped(UNAVAILABLE));
  });

  it("offers no button, and says why, while the server says Ask AI is off", () => {
    scene.availability = { on: false };
    const html = panel();
    expect(askButton(html)).toBe(false);
    expect(html).not.toContain("Ask AI sends your question");
    expect(html).toContain(escaped(NOT_SET_UP));
  });

  it.each(["owner", "retiredBoard", "noGroup"] as const)(
    "offers no button to the %s view, and keeps search",
    (role) => {
      workspace.snapshot = roleSnapshot(role);
      scene.query = "N";
      const html = panel();
      expect(askButton(html)).toBe(false);
      expect(html).toContain(escaped(NOT_FOR_VIEW));
      expect(html).toContain('aria-label="Search or ask a question"');
    },
  );
});

describe("search results", () => {
  it("shows the kind above the title, each result a link", () => {
    scene.query = workspace.snapshot.aircraft[0].registration;
    const html = panel();
    expect(html).toContain('aria-label="Matching records"');
    expect(html.indexOf("ask-ai-kind")).toBeLessThan(
      html.indexOf("ask-ai-title"),
    );
    expect(html).toMatch(/<a href="\/aircraft"[^>]*><span[^>]*>Aircraft</);
  });

  it("shows no results for one letter and says so for no match", () => {
    scene.query = "N";
    expect(panel()).not.toContain("Matching records");
    expect(panel()).not.toContain("No records match");
    scene.query = "zzzz-no-such-record";
    scene.availability = ON;
    expect(panel()).toContain("No records match. Try Ask AI.");
  });

  it.each([
    ["no answer yet", undefined],
    ["Ask AI off", { on: false } as const],
  ])("does not send people to Ask AI for no match with %s", (_why, answer) => {
    scene.query = "zzzz-no-such-record";
    scene.availability = answer;
    const html = panel();
    expect(html).toContain("No records match.<");
    expect(html).not.toContain("Try Ask AI");
  });

  it.each([
    [
      "an answer",
      { state: "answered", answer: { answer: "x", nearCap: false } },
    ],
    ["a refusal", { state: "failed", message: "Try again later." }],
  ] as const)(
    "does not repeat the offer for no match beside %s",
    (_what, reply) => {
      scene.query = "zzzz-no-such-record";
      scene.availability = ON;
      scene.reply = reply;
      const html = panel();
      expect(html).toContain("No records match.<");
      expect(html).not.toContain("Try Ask AI");
    },
  );

  it("does not send people to Ask AI for no match offline or in the demo", () => {
    scene.query = "zzzz-no-such-record";
    scene.availability = ON;
    workspace.demo = true;
    const html = panel();
    expect(askButton(html)).toBe(false);
    expect(html).toContain("No records match.<");
    expect(html).not.toContain("Try Ask AI");
  });

  it("lists at most twelve results", () => {
    const [first] = workspace.snapshot.aircraft;
    workspace.snapshot.aircraft = Array.from({ length: 15 }, (_, index) => ({
      ...first,
      uuid: `bulk-${index}`,
      registration: `N9${index}BULK`,
    }));
    scene.query = "BULK";
    expect(panel().match(/<li>/g)).toHaveLength(12);
  });

  it("shows markup in a record as text", () => {
    workspace.snapshot.aircraft[0].registration = HOSTILE;
    scene.query = "onerror";
    const html = panel();
    expect(html).toContain(escaped(HOSTILE));
    expect(html).not.toContain("<img");
  });
});

describe("an answer", () => {
  const answered = (answer: string, nearCap = false): Reply => ({
    state: "answered",
    answer: { answer, nearCap },
  });

  it("is shown as text, paragraph by paragraph", () => {
    const link = "[open it](https://example.test/x)";
    scene.reply = answered(`First ${HOSTILE}\n\nSecond ${link}`);
    const html = panel();
    expect(html).not.toContain("<img");
    expect(html).not.toContain('<a href="https://example.test');
    expect(html).toContain(`First ${escaped(HOSTILE)}</p>`);
    expect(html).toContain(`Second ${link}</p>`);
  });

  it("reminds people to check the record", () => {
    scene.reply = answered("N206MA is due soon.");
    expect(panel()).toContain(
      "Ask AI reads only what you can see. Check the record before you rely on an answer.",
    );
  });

  it("warns near the monthly cap only when the server says so", () => {
    scene.reply = answered("Done.", true);
    expect(panel()).toContain(
      "This month&#x27;s Ask AI budget is over 80% used; a system administrator can raise it in Settings → AI.",
    );
    scene.reply = answered("Done.", false);
    expect(panel()).not.toContain("budget is over");
  });

  it("is announced politely, with Thinking… while it is on its way", () => {
    scene.availability = ON;
    scene.reply = { state: "asking" };
    const html = panel();
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain("Thinking…");
    expect(html).toMatch(/disabled=""[^>]*>.*Asking…<\/button>/s);
  });
});

describe("a refusal", () => {
  it.each([
    "You've asked Ask AI 20 questions this hour. Try again later.",
    "This month's Ask AI budget is used up; it resets on 1 January.",
    "The Ask AI provider refused its key. A system administrator can update it in Settings → AI.",
  ])("shows %s as written, in an alert", (message) => {
    scene.reply = { state: "failed", message };
    const html = panel();
    expect(html).toContain(`role="alert"`);
    expect(html).toContain(escaped(message));
    expect(html).not.toContain("CONVEX");
  });

  it("holds only text, so nothing interactive sits inside the alert", () => {
    scene.reply = { state: "failed", message: "Try again later." };
    const alert = panel().match(/role="alert">(.*?<\/div><\/div>)/s)?.[1];
    expect(alert).toContain("Try again later.");
    expect(alert).not.toMatch(/<(button|a|input|select|textarea)\b/);
  });
});

describe("what the device asks the server", () => {
  const { backend } = workspace;
  const withEffects = () => {
    scene.runEffects = true;
    panel();
  };

  it.each(["admin", "mechanic"] as const)(
    "asks only whether Ask AI is on, once, for the %s who may ask",
    (role) => {
      workspace.snapshot =
        role === "admin" ? demoSnapshot() : roleSnapshot("mechanic");
      withEffects();
      expect(backend.assistantAvailability).toHaveBeenCalledTimes(1);
      expect(backend.assistantStatus).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["offline", () => Object.assign(workspace, { online: false })],
    ["not connected", () => Object.assign(workspace, { connected: false })],
    ["in the demo", () => Object.assign(workspace, { demo: true })],
    ["an owner view", () => (workspace.snapshot = roleSnapshot("owner"))],
    [
      "a retired board group",
      () => (workspace.snapshot = roleSnapshot("retiredBoard")),
    ],
    [
      "a member without read",
      () => (workspace.snapshot = roleSnapshot("noGroup")),
    ],
  ])("asks nothing %s", (_state, arrange) => {
    arrange();
    withEffects();
    expect(backend.assistantAvailability).not.toHaveBeenCalled();
    expect(backend.assistantStatus).not.toHaveBeenCalled();
  });

  it("offers Ask AI once the call answers on, by the same route", async () => {
    withEffects();
    await new Promise((resolve) => setTimeout(resolve, 0));
    scene.runEffects = false;
    const html = panel();
    expect(askButton(html)).toBe(true);
    expect(html).toContain(escaped(disclosureText(PROVIDER_LABEL)));
  });

  it.each([
    [
      "a refused session",
      new Error("An active account and session are required."),
    ],
    ["a lost connection", new TypeError("Failed to fetch")],
  ])(
    "offers search only when the call fails with %s",
    async (_why, failure) => {
      backend.assistantAvailability.mockRejectedValue(failure);
      withEffects();
      await new Promise((resolve) => setTimeout(resolve, 0));
      scene.runEffects = false;
      const html = panel();
      expect(backend.assistantAvailability).toHaveBeenCalledTimes(1);
      expect(askButton(html)).toBe(false);
      expect(html).not.toContain("Ask AI sends your question");
      expect(html).not.toContain(escaped(disclosureText(PROVIDER_LABEL)));
      expect(html).not.toContain(escaped(disclosureText(UNKNOWN_PROVIDER)));
      expect(html).toContain('aria-label="Search or ask a question"');
    },
  );

  it("never reads the administrator's settings status, in the code either", () => {
    for (const file of ["AskAI.tsx", "askAiOffer.ts"])
      expect(readFileSync(`src/components/${file}`, "utf8")).not.toContain(
        "assistantStatus",
      );
  });
});

describe("what the sidebar can reach", () => {
  const source = readFileSync("src/components/AskAI.tsx", "utf8");
  const flow = readFileSync("src/components/askAiFlow.ts", "utf8");

  it("sends from one place: the Ask AI button's click", () => {
    expect(source.match(/\bask\(query\)/g)).toHaveLength(1);
    expect(source).toContain('type="button"');
    expect(source).toContain("onClick={() => void ask(query)}");
  });

  it("never renders markup, and keeps a question out of storage and the URL", () => {
    const FORBIDDEN =
      /dangerouslySetInnerHTML|innerHTML|localStorage|sessionStorage|indexedDB|setState|enqueue|history|location|navigate|URLSearchParams/;
    expect(source).not.toMatch(FORBIDDEN);
    expect(flow).not.toMatch(FORBIDDEN);
  });
});
