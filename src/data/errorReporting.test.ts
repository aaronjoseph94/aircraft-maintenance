/**
 * Responsibility: Pins what error reporting lets leave the device: nothing
 *   without the install's DSN; with one, only scrubbed error reports, tagged
 *   per install and capped per page load, and Sentry's own internal events
 *   without the page path.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/data/errorReporting.ts, src/domain/rejection.ts, vitest
 *   (mocks @sentry/react; the last suite runs the real SDK).
 */
import type { BrowserOptions, ErrorEvent, EventHint } from "@sentry/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ErrorReportingSettings } from "./errorReporting";

type Sentry = typeof import("@sentry/react");
type Integration = ReturnType<Sentry["getDefaultIntegrations"]>[number];

const DSN = "https://public@o1.ingest.us.sentry.io/1";
const SETTINGS: ErrorReportingSettings = {
  dsn: DSN,
  environment: "staging",
  installId: "acme-records",
};
const PAGE =
  "https://ops.example.org/aircraft/3f2b9c1e-8a4d-4e6f-9b2a-1c3d5e7f9a0b/records?tab=parts#notes";
const SCRUBBED_PAGE = "https://ops.example.org/aircraft/:id/records";
const USER_AGENT = "Mozilla/5.0 (iPad; CPU OS 18_1 like Mac OS X)";
const CHUNK = "https://ops.example.org/assets/Records-DdK3a9xQ.js";
// The names Sentry 11.10's getDefaultIntegrations gives, in its order.
const KEPT_DEFAULTS = [
  "EventFilters",
  "FunctionToString",
  "ConversationId",
  "BrowserApiErrors",
  "Breadcrumbs",
  "Console",
  "GlobalHandlers",
  "LinkedErrors",
  "Dedupe",
];

const sdk = vi.hoisted(() => ({
  loaded: false,
  failLoad: false,
  init: vi.fn<(options: BrowserOptions) => void>(),
  captureException: vi.fn(),
  rootHandler: vi.fn(),
}));

// Registered for each load, so every test imports the SDK afresh.
function mockSentry() {
  if (sdk.failLoad)
    throw new Error("Failed to fetch dynamically imported module");
  sdk.loaded = true;
  return {
    init: sdk.init,
    captureException: sdk.captureException,
    reactErrorHandler: () => sdk.rootHandler,
    makeFetchTransport: "fetch",
    makeBrowserOfflineTransport: (inner: unknown) => ({ offlineOver: inner }),
  };
}

beforeEach(() => {
  sdk.loaded = false;
  sdk.failLoad = false;
  vi.resetModules();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe("without a DSN", () => {
  it("reports nothing and never loads the SDK", async () => {
    const reporting = await start({ environment: "production" });

    reporting.captureError(new Error("registration failed"));

    expect(reporting.errorReportingEnabled()).toBe(false);
    expect(reporting.reactErrorHandlers()).toEqual({});
    expect(sdk.loaded).toBe(false);
  });

  it("is off until the install config is known", async () => {
    const reporting = await load();

    reporting.captureError(new Error("/config.json is not valid"));

    expect(reporting.errorReportingEnabled()).toBe(false);
    expect(reporting.reactErrorHandlers()).toEqual({});
    expect(sdk.loaded).toBe(false);
  });
});

describe("with a DSN", () => {
  it("starts Sentry once, offline-capable, without personal data", async () => {
    const reporting = await start();
    await reporting.initErrorReporting(SETTINGS);

    expect(sdk.init).toHaveBeenCalledOnce();
    expect(sentOptions()).toMatchObject({
      dsn: DSN,
      dataCollection: {
        userInfo: false,
        cookies: false,
        httpHeaders: { request: { allow: ["User-Agent"] }, response: false },
        httpBodies: [],
        urlQueryParams: false,
      },
      transport: { offlineOver: "fetch" },
      transportOptions: { flushAtStartup: true },
    });
  });

  it("is on from the call, before the SDK has loaded", async () => {
    const reporting = await load();

    const started = reporting.initErrorReporting(SETTINGS);

    expect(reporting.errorReportingEnabled()).toBe(true);
    expect(Object.keys(reporting.reactErrorHandlers())).toEqual([
      "onUncaughtError",
      "onCaughtError",
    ]);
    await started;
  });

  it("keeps the first settings of a page load", async () => {
    const reporting = await start();

    await reporting.initErrorReporting({ environment: "production" });

    expect(reporting.errorReportingEnabled()).toBe(true);
    expect(sentOptions().environment).toBe("staging");
  });

  it("tags every report with the install and its environment", async () => {
    await start();

    expect(sentOptions()).toMatchObject({
      environment: "staging",
      initialScope: { tags: { installId: "acme-records" } },
    });
  });

  it("tags an install without an id as unknown", async () => {
    await start({ dsn: DSN, environment: "production" });

    expect(sentOptions()).toMatchObject({
      environment: "production",
      initialScope: { tags: { installId: "unknown" } },
    });
  });

  it.each([
    ["the build's release id", "0123abc", "0123abc"],
    ["no release for a development build", "development", undefined],
    ["no release where nothing defines it", undefined, undefined],
  ])("names %s", async (_case, releaseId, release) => {
    if (releaseId !== undefined) vi.stubGlobal("__RELEASE_ID__", releaseId);
    await start();

    expect(sentOptions().release).toBe(release);
  });

  it("sends every error, with at most 30 breadcrumbs", async () => {
    await start();

    expect(sentOptions()).toMatchObject({ sampleRate: 1, maxBreadcrumbs: 30 });
  });

  // Anything else Sentry can send (sessions, client reports, traces, logs,
  // replays) needs an option or an integration named here.
  it("sets no other option: no client reports, tracing, logs or replay", async () => {
    await start();

    expect(Object.keys(sentOptions()).sort()).toEqual([
      "beforeBreadcrumb",
      "beforeSend",
      "dataCollection",
      "dsn",
      "environment",
      "initialScope",
      "integrations",
      "maxBreadcrumbs",
      "release",
      "sampleRate",
      "sendClientReports",
      "transport",
      "transportOptions",
    ]);
    expect(sentOptions().sendClientReports).toBe(false);
  });

  it("keeps Sentry's defaults but sessions, HttpContext and CultureContext, and adds the scrubbed request", async () => {
    const { getDefaultIntegrations } =
      await vi.importActual<Sentry>("@sentry/react");
    await start();

    const names = installed(getDefaultIntegrations({})).map(({ name }) => name);

    expect(names).toEqual([...KEPT_DEFAULTS, "ScrubbedRequest"]);
  });

  it("strips the user, query strings, cookies and headers before sending", async () => {
    await start();
    const event: ErrorEvent = {
      type: undefined,
      user: { id: "user-1", email: "pilot@example.org" },
      request: {
        url: "https://ops.example.org/work-orders?code=one-time#top",
        cookies: { session: "abc" },
        headers: { Referer: "https://ops.example.org/?code=one-time" },
      },
      breadcrumbs: [
        { category: "navigation", data: { from: "/?code=x", to: "/fleet#t" } },
        { category: "fetch", data: { url: "/api?token=y", method: "GET" } },
      ],
    };

    const sent = await send(event);

    expect(sent).toEqual({
      type: undefined,
      request: { url: "https://ops.example.org/work-orders" },
      breadcrumbs: [
        { category: "navigation", data: { from: "/", to: "/fleet" } },
        { category: "fetch", data: { url: "/api", method: "GET" } },
      ],
    });
  });

  it("drops typing from the breadcrumbs and scrubs the rest", async () => {
    await start();
    const { beforeBreadcrumb } = sentOptions();

    expect(
      beforeBreadcrumb?.({
        category: "ui.input",
        message: 'input[name="description"]',
      }),
    ).toBeNull();
    expect(
      beforeBreadcrumb?.({ category: "navigation", data: { to: "/a/123" } }),
    ).toEqual({ category: "navigation", data: { to: "/a/:id" } });
  });

  it("sends a refusal's every value as [refusal], under its class's name", async () => {
    await start();
    // The class of the module graph the reporter was loaded in.
    const { Rejection } = await import("../domain/rejection");
    const refusal = new Rejection("N206DF is grounded: Dana Whitfield.");

    const sent = await send(linkedErrors(), { originalException: refusal });

    expect(sent).toEqual(scrubbedLinkedErrors("[refusal]"));
  });

  it("sends any other error's text as [text]", async () => {
    await start();
    const fault = new Error("N206DF is grounded: Dana Whitfield.");

    const sent = await send(linkedErrors(), { originalException: fault });

    expect(sent).toEqual(scrubbedLinkedErrors("[text]"));
  });

  it("drops every report after the tenth in a page load", async () => {
    await start();

    const sent = [];
    for (let report = 1; report <= 12; report++)
      sent.push(await send({ type: undefined, message: `fault ${report}` }));

    expect(sent.map((event) => event !== null)).toEqual([
      ...Array<boolean>(10).fill(true),
      false,
      false,
    ]);
  });

  it("forwards React root errors and other failures", async () => {
    const reporting = await start();
    const error = new Error("render failed");
    const errorInfo = { componentStack: "\n    at Workspace" };

    const { onUncaughtError, onCaughtError } = reporting.reactErrorHandlers();
    onUncaughtError?.(error, errorInfo);
    onCaughtError?.(error, errorInfo);
    reporting.captureError(error);

    await vi.waitFor(() => {
      expect(sdk.rootHandler).toHaveBeenCalledTimes(2);
      expect(sdk.captureException).toHaveBeenCalledWith(error);
    });
    expect(sdk.rootHandler).toHaveBeenCalledWith(error, errorInfo);
    expect(sdk.init).toHaveBeenCalledOnce();
  });

  it("stays off for the page load when the SDK cannot load", async () => {
    sdk.failLoad = true;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const reporting = await start();

    reporting.captureError(new Error("registration failed"));

    expect(sdk.init).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledOnce();
  });
});

// The real SDK, with only its network replaced, on a page whose address
// holds a record id, a query and a fragment.
describe("what reaches Sentry's transport", () => {
  const sent: SentItem[] = [];

  beforeEach(() => {
    sent.length = 0;
    vi.stubGlobal("location", new URL(PAGE));
    vi.stubGlobal("navigator", { userAgent: USER_AGENT });
    // BrowserApiErrors wraps XMLHttpRequest, which this runtime lacks.
    vi.stubGlobal("XMLHttpRequest", class {});
    vi.doMock("@sentry/react", async () => {
      const real = await vi.importActual<Sentry>("@sentry/react");
      return { ...real, makeBrowserOfflineTransport: () => capture(real) };
    });
  });
  afterEach(async () => {
    const { getClient } = await import("@sentry/react");
    await getClient()?.close();
  });

  it("an error, scrubbed, with the route and User-Agent the scrubber keeps", async () => {
    const reporting = await import("./errorReporting");
    await reporting.initErrorReporting(SETTINGS);

    reporting.captureError(
      new TypeError(`Failed to fetch dynamically imported module: ${CHUNK}`),
    );

    const [event] = await eventsSent(1);
    expect(event.exception?.values?.[0]?.value).toBe(
      `Failed to fetch dynamically imported module: ${CHUNK}`,
    );
    expect(event.request).toEqual({
      url: SCRUBBED_PAGE,
      headers: { "User-Agent": USER_AGENT },
    });
    expect(event.tags).toEqual({ installId: "acme-records" });
    expect(event.environment).toBe("staging");
  });

  // An error inside Sentry's pipeline makes it send an event of its own that
  // skips beforeSend and the event processors.
  it("Sentry's own internal event, without the page path or the locale", async () => {
    const reporting = await import("./errorReporting");
    await reporting.initErrorReporting(SETTINGS);
    const { getClient } = await import("@sentry/react");
    let failed = false;
    getClient()?.on("postprocessEvent", () => {
      if (failed) return;
      failed = true;
      throw new Error("pipeline failed");
    });

    reporting.captureError(new Error("Could not open the logbook"));

    const [event] = await eventsSent(1);
    expect(event.exception?.values?.[0]?.mechanism?.type).toBe("internal");
    expect(event.request).toEqual({
      url: SCRUBBED_PAGE,
      headers: { "User-Agent": USER_AGENT },
    });
    expect(event.contexts).not.toHaveProperty("culture");
    expect(JSON.stringify(event)).not.toMatch(/3f2b9c1e|tab=parts|#notes/);
  });

  function capture(real: Sentry) {
    return (options: Parameters<Sentry["createTransport"]>[0]) =>
      real.createTransport(options, async ({ body }) => {
        sent.push(...itemsOf(String(body)));
        return { statusCode: 200 };
      });
  }

  async function eventsSent(count: number): Promise<ErrorEvent[]> {
    await vi.waitFor(() => expect(sent.length).toBeGreaterThanOrEqual(count));
    expect(sent.map(({ type }) => type)).toEqual(Array(count).fill("event"));
    return sent.map(({ payload }) => payload);
  }
});

interface SentItem {
  type: string;
  payload: ErrorEvent;
}

// An envelope is a header line, then a header line and a payload line for
// each item.
function itemsOf(envelope: string): SentItem[] {
  const lines = envelope.split("\n").slice(1);
  const items: SentItem[] = [];
  for (let at = 0; at + 1 < lines.length; at += 2)
    items.push({
      type: (JSON.parse(lines[at]) as { type: string }).type,
      payload: JSON.parse(lines[at + 1]) as ErrorEvent,
    });
  return items;
}

// A refusal whose cause is another, as LinkedErrors lists them (deepest
// first), with fields the scrubber must remove or reduce.
function linkedErrors(): ErrorEvent {
  return {
    type: undefined,
    user: { email: "dana@example.org" },
    extra: { form: { description: "Left main gear shimmy" } },
    request: {
      url: `${PAGE.split("?")[0]}?tab=parts`,
      headers: { "User-Agent": USER_AGENT, Referer: PAGE },
    },
    contexts: { culture: { locale: "en-US", timezone: "America/Denver" } },
    exception: {
      values: [
        {
          type: "Error",
          value: "Open discrepancy: Left main gear shimmy",
          stacktrace: {
            frames: [
              {
                filename: "https://ops.example.org/assets/index-Ab1.js?v=2",
                function: "submit",
                lineno: 12,
                colno: 7,
                in_app: true,
                vars: { pilot: "Dana Whitfield" },
              },
            ],
          },
        },
        { type: "Error", value: "N206DF is grounded: Dana Whitfield." },
      ],
    },
  };
}

// linkedErrors() as the scrubber sends it, each value replaced by `value`.
function scrubbedLinkedErrors(value: string): ErrorEvent {
  return {
    type: undefined,
    request: { url: SCRUBBED_PAGE, headers: { "User-Agent": USER_AGENT } },
    contexts: {},
    exception: {
      values: [
        {
          type: "Error",
          value,
          stacktrace: {
            frames: [
              {
                filename: "https://ops.example.org/assets/index-Ab1.js",
                function: "submit",
                lineno: 12,
                colno: 7,
                in_app: true,
              },
            ],
          },
        },
        { type: "Error", value },
      ],
    },
  };
}

async function load() {
  vi.doMock("@sentry/react", mockSentry);
  return import("./errorReporting");
}

async function start(settings: ErrorReportingSettings = SETTINGS) {
  const reporting = await load();
  await reporting.initErrorReporting(settings);
  return reporting;
}

function sentOptions(): BrowserOptions {
  return sdk.init.mock.calls[0][0];
}

async function send(event: ErrorEvent, hint: EventHint = {}) {
  return sentOptions().beforeSend?.(event, hint);
}

function installed(defaults: Integration[]): Integration[] {
  const { integrations } = sentOptions();
  if (typeof integrations !== "function")
    throw new Error("Expected integrations to filter Sentry's defaults");
  return integrations(defaults);
}
