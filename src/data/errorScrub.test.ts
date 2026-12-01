/**
 * Responsibility: Pins what the error-report scrubber removes from realistic
 *   Sentry events and breadcrumbs, and what it keeps for diagnosis.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/data/errorScrub.ts, @sentry/react (types only).
 *
 * Events have the shapes @sentry/react 11 builds; the extra fields stand for
 * what other code, replay or a later SDK could add. Most free-text inputs are
 * the leak probes of the module's privacy review.
 */
import type { Breadcrumb, ErrorEvent } from "@sentry/react";
import { describe, expect, it } from "vitest";
import {
  scrubBreadcrumb,
  scrubEvent,
  scrubPath,
  scrubText,
} from "./errorScrub";

const AIRCRAFT_UUID = "3f2b9c1e-8a4d-4e6f-9b2a-1c3d5e7f9a0b";
const WORK_ORDER_ID = "kd7c2m9q4x8w1n5r3t6y0p2a8s4d7f1g";
const ASSET = "https://ops.example.org/assets/index-DdK3a9xQ.js";
// A token as convex/fileTokens.ts signs it: its payload holds the storage id
// and the file name "N206DF annual inspection.pdf".
const FILE_TOKEN =
  "v1.k1.eyJzIjoia2cyYjdkNHg5bTFxNXc4bjNyNnQweTJwNGE3czlkMWYiLCJlIjoxNzY0NTkwNzAwMDAwLCJ0IjoiYXBwbGljYXRpb24vcGRmIiwibiI6Ik4yMDZERiBhbm51YWwgaW5zcGVjdGlvbi5wZGYifQ.yOT_kzSfuK0p9TO3IJxuUXm7WyL9Otem7JR033riAUI";
const FILE_LINK = `https://x.convex.site/files/v1/${FILE_TOKEN}`;
const COMPONENT_STACK = "\n    at WorkOrderParts\n    at WorkOrders";
const IPAD_AGENT = "Mozilla/5.0 (iPad; CPU OS 18_1 like Mac OS X)";
const MECHANISM = { type: "auto.function.react.error_handler", handled: false };
const DEBUG_META = {
  images: [
    {
      type: "sourcemap" as const,
      code_file: ASSET,
      debug_id: "c941d872-b1b2-4d71-a9f1-5a7d1e6c2f30",
    },
  ],
};
const DEVICE_CONTEXTS = {
  browser: { name: "Mobile Safari", version: "18.1" },
  os: { name: "iPadOS", version: "18.1" },
  device: { family: "iPad", model: "iPad13,4" },
};
const REFUSALS = [
  "C-GABC is grounded: Open discrepancy: Jordan Lee reported smoke in cabin after run-up; Propeller S/N 87412: overhaul past due; AD 2020-12-34 overdue. Resolve these items…",
  "This label belongs to Hangar 2 Medevac. Switch to that Flight Program…",
  "Template already exists: Jordan Lee 100-hour.",
  "Insufficient stock for 3041-A2.",
  "Work order WO-1042 is closed; PO-2026-0042 line 3",
  "N206DF is grounded: Open discrepancy: Left main gear shimmy reported by Dana Whitfield.",
];
const CONVEX_CALL = "[CONVEX M(flights:submit)] [Request ID: 8f3a1c2b9d4e5f60]";

describe("scrubEvent", () => {
  it("scrubs a render error from the work-order screen", () => {
    expect(scrubEvent(workOrderRenderError())).toEqual(scrubbedRenderError());
  });

  it("keeps what diagnosis needs", () => {
    expect(scrubEvent(workOrderRenderError())).toMatchObject({
      release: "8f3a1c2",
      environment: "production",
      exception: {
        values: [
          { type: "Rejection" },
          {
            type: "TypeError",
            mechanism: MECHANISM,
            stacktrace: { frames: [SCRUBBED_FRAME] },
          },
        ],
      },
      debug_meta: DEBUG_META,
      request: { headers: { "User-Agent": IPAD_AGENT } },
      contexts: { react: { componentStack: COMPONENT_STACK } },
      tags: { installId: "acme-records" },
      breadcrumbs: SCRUBBED_BREADCRUMBS.map(({ category, timestamp }) => ({
        category,
        timestamp,
      })),
    });
  });

  it("drops every field no keep-list names, at each level", () => {
    expect(scrubEvent(EVENT_WITH_UNKNOWN_FIELDS)).toEqual(
      EVENT_WITHOUT_UNKNOWN_FIELDS,
    );
  });

  it("scrubs a reported message, plain or parameterized", () => {
    expect(
      scrubEvent({
        type: undefined,
        message: "Sync failed for pilot@example.org",
      }),
    ).toEqual({ type: undefined, message: "Sync failed for [email]" });
    expect(
      scrubEvent({
        type: undefined,
        logentry: {
          message: "Sync failed for %s on N206DF",
          params: ["pilot@example.org"],
        },
      }),
    ).toEqual({
      type: undefined,
      logentry: { message: "Sync failed for %s on [tail]" },
    });
  });

  it.each(REFUSALS)(
    "replaces a ConvexError's refusal, keeping the function: %s",
    (refusal) => {
      const value = convexFailure(refusal);

      expect(errorValue("ConvexError", value)).toBe(`${CONVEX_CALL} [refusal]`);
    },
  );

  it.each(REFUSALS)("replaces a Rejection's text: %s", (refusal) => {
    expect(errorValue("Rejection", refusal)).toBe("[refusal]");
  });

  it.each([
    [
      "Sentry's casing",
      {
        "User-Agent": IPAD_AGENT,
        Referer: `https://ops.example.org/aircraft/${AIRCRAFT_UUID}/records`,
        Cookie: "session=s3ss10n",
        Authorization: "Bearer eyJhbGciOiJIUzI1NiJ9.e30.sig",
      },
      { "User-Agent": IPAD_AGENT },
    ],
    [
      "lower case",
      { "user-agent": IPAD_AGENT, referer: "https://ops.example.org/fleet" },
      { "user-agent": IPAD_AGENT },
    ],
    ["none", { Referer: "https://ops.example.org/fleet" }, undefined],
  ])(
    "keeps only the User-Agent request header (%s)",
    (_casing, headers, kept) => {
      const url = "https://ops.example.org/fleet";

      expect(
        scrubEvent({ type: undefined, request: { url, headers } }),
      ).toEqual({ type: undefined, request: { url, headers: kept } });
    },
  );

  it("drops values of the wrong type instead of throwing", () => {
    const malformed: ErrorEvent = JSON.parse(
      '{"message":42,"transaction":7,"exception":{"values":[{"type":"TypeError","value":null}]},"breadcrumbs":[{"category":"console","message":5,"data":null}]}',
    );

    expect(scrubEvent(malformed)).toEqual({
      type: undefined,
      exception: { values: [{ type: "TypeError" }] },
      breadcrumbs: [{ category: "console" }],
    });
  });

  it("changes nothing on a second pass, as breadcrumbs get one", () => {
    expect(scrubEvent(scrubbedRenderError())).toEqual(scrubbedRenderError());
  });
});

describe("scrubBreadcrumb", () => {
  it.each(["ui.click", "ui.keypress"])(
    "keeps a %s selector's attribute names and component, not text",
    (category) => {
      const crumb: Breadcrumb = {
        category,
        message: `li#aircraft-${AIRCRAFT_UUID}-row > button[title="Sign off as Dana Whitfield"]`,
        data: {
          "ui.component_name": "SignOffButton",
          node: { tagName: "button", textContent: "Sign off N206DF" },
        },
      };

      expect(scrubBreadcrumb(crumb)).toEqual({
        category,
        message: "li#aircraft-[id]-row > button[title]",
        data: { "ui.component_name": "SignOffButton" },
      });
    },
  );

  it("keeps an xhr request's method and status, not its query or sizes", () => {
    const crumb: Breadcrumb = {
      category: "xhr",
      type: "http",
      data: {
        method: "POST",
        url: "https://x.convex.cloud/api/storage/upload?token=abc",
        status_code: 200,
        request_body_size: 482113,
      },
    };

    expect(scrubBreadcrumb(crumb)).toEqual({
      category: "xhr",
      type: "http",
      data: {
        method: "POST",
        url: "https://x.convex.cloud/api/storage/upload",
        status_code: 200,
      },
    });
  });

  it("keeps only the addresses in any other breadcrumb's data", () => {
    const crumb: Breadcrumb = {
      category: "ui.slowClickDetected",
      message: 'button[aria-label="Close work order WO-1042 for N206DF"]',
      data: {
        url: `https://ops.example.org/work-orders/${WORK_ORDER_ID}?tab=parts`,
        route: "/work-orders/$id",
        node: { tagName: "button", textContent: "Close N206DF" },
        clickCount: 1,
      },
    };

    expect(scrubBreadcrumb(crumb)).toEqual({
      category: "ui.slowClickDetected",
      message: 'button[aria-label="[text]"]',
      data: { url: "https://ops.example.org/work-orders/:id" },
    });
  });

  it.each(REFUSALS)(
    "replaces the refusal in the Convex client's console line: %s",
    (refusal) => {
      const line = convexFailure(refusal);
      const crumb: Breadcrumb = {
        category: "console",
        level: "error",
        message: line,
        data: { arguments: [line], logger: "console" },
      };

      expect(scrubBreadcrumb(crumb)).toEqual({
        category: "console",
        level: "error",
        message: `${CONVEX_CALL} Server Error\nUncaught ConvexError: [refusal]`,
        data: { logger: "console" },
      });
    },
  );
});

describe("scrubText", () => {
  it.each([
    [
      "Sync failed for pilot@example.org and ops.lead@example.org",
      "Sync failed for [email] and [email]",
    ],
    ["Alerts go to ops+alerts@example.org", "Alerts go to [email]"],
    ["Sent to pilot%40example.org", "Sent to [email]"],
    ["Sent to pilot@localhost", "Sent to [email]"],
    ["Sent to pilot@bücher.de", "Sent to [email]"],
    ["Sent to jürgen.müller@flugschule.de", "Sent to [email]"],
    ["Login jordan.lee:hunter2@ops.example.org failed", "Login [email] failed"],
    ["N12345 is due", "[tail] is due"],
    ["Ferry N1AB with N206DF", "Ferry [tail] with [tail]"],
    ["N206DF_logbook_p12.jpg", "[tail]_logbook_p12.jpg"],
    ["Photo p12_N206DF.jpg", "Photo p12_[tail].jpg"],
    ["n206df was grounded", "[tail] was grounded"],
    ["NO change: N0 and Navigate stay", "NO change: N0 and Navigate stay"],
    ["Part N12IO stays", "Part N12IO stays"],
    ["Serial SN12345 stays", "Serial SN12345 stays"],
    ["Code N12ABC stays", "Code N12ABC stays"],
    [`Aircraft ${AIRCRAFT_UUID} not found`, "Aircraft [id] not found"],
    [
      `Aircraft ${AIRCRAFT_UUID.toUpperCase()} not found`,
      "Aircraft [id] not found",
    ],
    [`Missing ${WORK_ORDER_ID.slice(0, 31)}`, "Missing [id]"],
    [`Missing ${WORK_ORDER_ID}a8s4d`, "Missing [id]"],
    [
      `Short ${WORK_ORDER_ID.slice(0, 30)}`,
      `Short ${WORK_ORDER_ID.slice(0, 30)}`,
    ],
    [`Long ${WORK_ORDER_ID}a8s4d7`, `Long ${WORK_ORDER_ID}a8s4d7`],
    [
      "Cannot read properties of undefined (reading 'hobbs')",
      "Cannot read properties of undefined (reading 'hobbs')",
    ],
    ['Description "Left main gear shimmy" is', 'Description "[text]" is'],
    ['Set "x" here', 'Set "[text]" here'],
    [
      "Add vendor “Hangar Supply Co.” using Quick add",
      "Add vendor “[text]” using Quick add",
    ],
    [
      `Failed to load https://ops.example.org/aircraft/${AIRCRAFT_UUID}?search=left+main+gear`,
      "Failed to load https://ops.example.org/aircraft/:id",
    ],
    [
      `Download failed: ${FILE_LINK}`,
      "Download failed: https://x.convex.site/files/v1/:id",
    ],
    [
      `Failed to fetch /files/v1/${FILE_TOKEN}`,
      "Failed to fetch /files/v1/v1.k1.[token].[token]",
    ],
    [FILE_TOKEN, "v1.k1.[token].[token]"],
    ["Rejection: N206DF is grounded by Dana Whitfield", "Rejection: [refusal]"],
  ])("scrubs %j", (text, scrubbed) => {
    expect(scrubText(text)).toBe(scrubbed);
  });

  it.each([
    [
      'The inspection "Torque 3/8" bolts, per Jordan Lee" on N206DF is linked…',
      'The inspection "[text]',
    ],
    [
      "Add vendor “The “Hangar” Shop of Jordan Lee” using Quick add…",
      "Add vendor “[text]” using Quick add…",
    ],
    [
      '{"note":"Replaced 3/8\\" bolt for Jordan Lee","aircraft":"N206DF"}',
      '{"[text]',
    ],
    ['Add vendor “Jordan Lee Aviation" using Quick add', "Add vendor “[text]"],
    ['Squawk “Jordan said "loose” on taxi" again', "Squawk “[text]” again"],
    ["Remark ‘Jordan’s bolt’ noted", "Remark ‘[text]’ noted"],
    ["Note «Jordan Lee» filed", "Note «[text]» filed"],
    [
      "Event `ErrorEvent` captured as exception with message `Uncaught Error: page 3 of Jordan Lee logbook`",
      "Event `[text]`",
    ],
  ])(
    "scrubs from the first opening quote to the last closing one: %j",
    (text, scrubbed) => {
      expect(scrubText(text)).toBe(scrubbed);
    },
  );

  it("removes quoted text of any length, and the quoted text after it", () => {
    const description = "Left main gear shimmies on taxi. ".repeat(8);

    expect(
      scrubText(`Card “${description}”, "", "${description}", "short note"`),
    ).toBe("Card “[text]”");
  });

  it("scrubs a 40,000-character token in linear time", () => {
    const token = `eyJ${"a7".repeat(20_000)}`;
    const started = performance.now();

    expect(scrubText(`Bad token ${token}`)).toBe("Bad token [token]");
    expect(performance.now() - started).toBeLessThan(LINEAR_TIME_BUDGET_MS);
  });
});

describe("scrubPath", () => {
  it.each([
    [`/aircraft/${AIRCRAFT_UUID}/records?x=1`, "/aircraft/:id/records"],
    ["/work-orders/123", "/work-orders/:id"],
    ["/fleet", "/fleet"],
    [
      `https://ops.example.org/work-orders/${WORK_ORDER_ID}#notes`,
      "https://ops.example.org/work-orders/:id",
    ],
    ["/aircraft/N206DF/inspections", "/aircraft/:id/inspections"],
    ["/aircraft/n206df/records", "/aircraft/:id/records"],
    ["/users/pilot@example.org/edit", "/users/:id/edit"],
    ["/users/pilot%40example.org/edit", "/users/:id/edit"],
    [
      "https://jordan:hunter2@ops.example.org/fleet",
      "https://ops.example.org/fleet",
    ],
    [FILE_LINK, "https://x.convex.site/files/v1/:id"],
    [ASSET, ASSET],
    [`/a/${"b".repeat(64)}/c/${"d".repeat(65)}`, `/a/${"b".repeat(64)}/c/:id`],
  ])("scrubs %s", (url, scrubbed) => {
    expect(scrubPath(url)).toBe(scrubbed);
  });
});

// The 40,000-character token took 0.9 s with the old email rule, whose time
// grew with the square of the length; a linear scrub takes a few ms.
const LINEAR_TIME_BUDGET_MS = 250;

const SCRUBBED_FRAME = {
  filename: ASSET,
  abs_path: ASSET,
  function: "WorkOrderParts",
  lineno: 1,
  colno: 48213,
  in_app: true,
};

const RAW_BREADCRUMBS: Breadcrumb[] = [
  {
    timestamp: 1764590391.2,
    category: "navigation",
    data: { from: `/aircraft/${AIRCRAFT_UUID}/records`, to: "/fleet" },
  },
  {
    timestamp: 1764590393.8,
    category: "fetch",
    type: "http",
    level: "info",
    data: {
      method: "POST",
      url: "https://x.convex.cloud/api/query?token=abc",
      "url.query": "token=abc",
      status_code: 200,
      request_body_size: 96,
      response_body_size: 2048,
    },
  },
  {
    timestamp: 1764590395.1,
    category: "fetch",
    type: "http",
    level: "warning",
    data: { method: "GET", url: FILE_LINK, status_code: 403 },
  },
  {
    timestamp: 1764590397.4,
    category: "ui.click",
    message:
      'button.btn[aria-label="Close work order WO-1042 for N206DF"][type="button"]',
  },
  {
    timestamp: 1764590398.9,
    category: "ui.input",
    message: 'input[name="description"]',
  },
  {
    timestamp: 1764590400.3,
    category: "console",
    level: "warning",
    message: "Sync failed for pilot@example.org",
    data: {
      arguments: ["Sync failed for", "pilot@example.org"],
      logger: "console",
    },
  },
  {
    timestamp: 1764590401,
    category: "sentry.event",
    event_id: "9e8d7c6b5a4f3e2d1c0b9a8f7e6d5c4b",
    level: "error",
    message:
      "Rejection: Job card “100-hour N206DF” depends on a card selected for deletion.",
  },
];

const SCRUBBED_BREADCRUMBS: Breadcrumb[] = [
  {
    timestamp: 1764590391.2,
    category: "navigation",
    data: { from: "/aircraft/:id/records", to: "/fleet" },
  },
  {
    timestamp: 1764590393.8,
    category: "fetch",
    type: "http",
    level: "info",
    data: {
      method: "POST",
      url: "https://x.convex.cloud/api/query",
      status_code: 200,
    },
  },
  {
    timestamp: 1764590395.1,
    category: "fetch",
    type: "http",
    level: "warning",
    data: {
      method: "GET",
      url: "https://x.convex.site/files/v1/:id",
      status_code: 403,
    },
  },
  {
    timestamp: 1764590397.4,
    category: "ui.click",
    message: "button.btn[aria-label][type]",
  },
  {
    timestamp: 1764590400.3,
    category: "console",
    level: "warning",
    message: "Sync failed for [email]",
    data: { logger: "console" },
  },
  {
    timestamp: 1764590401,
    category: "sentry.event",
    event_id: "9e8d7c6b5a4f3e2d1c0b9a8f7e6d5c4b",
    level: "error",
    message: "Rejection: [refusal]",
  },
];

const EVENT_BASICS: ErrorEvent = {
  type: undefined,
  event_id: "4c1f9a7e2b8d4e6f9a0b1c2d3e4f5a6b",
  timestamp: 1764590402.517,
  level: "error",
  platform: "javascript",
  environment: "production",
  release: "8f3a1c2",
  sdk: { name: "sentry.javascript.react", version: "11.10.0" },
  debug_meta: DEBUG_META,
};

const RENDER_ERROR: ErrorEvent = {
  ...EVENT_BASICS,
  user: { id: "j57a8kd2m4x9w1n5r3t6y0p2a8s4d7f1", email: "pilot@example.org" },
  request: {
    url: `https://ops.example.org/work-orders/${WORK_ORDER_ID}?tab=parts#notes`,
    cookies: { session: "s3ss10n" },
    headers: {
      "User-Agent": IPAD_AGENT,
      Referer: `https://ops.example.org/aircraft/${AIRCRAFT_UUID}/records`,
    },
    data: { description: "Left main gear shimmy" },
    query_string: "tab=parts",
  },
  transaction: `/work-orders/${WORK_ORDER_ID}`,
  extra: { form: { description: "Left main gear shimmy" } },
  exception: {
    values: [
      {
        type: "Rejection",
        value:
          "Add vendor “Hangar Supply Co.” using Quick add or Add vendor before saving.",
      },
      {
        type: "TypeError",
        value: `Cannot read properties of undefined (reading 'hobbs') for N206DF "Left main gear shimmy"`,
        mechanism: MECHANISM,
        stacktrace: {
          frames: [
            { ...SCRUBBED_FRAME, vars: { note: "Left main gear shimmy" } },
          ],
        },
      },
    ],
  },
  contexts: {
    react: { componentStack: COMPONENT_STACK },
    ...DEVICE_CONTEXTS,
    trace: {
      trace_id: "5b2f8c3a1e9d4f7a8b6c5d4e3f2a1b0c",
      span_id: "8b6c5d4e",
    },
    culture: { locale: "en-US", timezone: "America/Denver" },
    workOrder: { number: "WO-1042", aircraft: "N206DF" },
  },
  tags: { installId: "acme-records", aircraft: "N206DF" },
  breadcrumbs: RAW_BREADCRUMBS,
};

const SCRUBBED_RENDER_ERROR: ErrorEvent = {
  ...EVENT_BASICS,
  request: {
    url: "https://ops.example.org/work-orders/:id",
    headers: { "User-Agent": IPAD_AGENT },
  },
  transaction: "/work-orders/:id",
  exception: {
    values: [
      { type: "Rejection", value: "[refusal]" },
      {
        type: "TypeError",
        value: `Cannot read properties of undefined (reading 'hobbs') for [tail] "[text]"`,
        mechanism: MECHANISM,
        stacktrace: { frames: [SCRUBBED_FRAME] },
      },
    ],
  },
  contexts: { react: { componentStack: COMPONENT_STACK }, ...DEVICE_CONTEXTS },
  tags: { installId: "acme-records" },
  breadcrumbs: SCRUBBED_BREADCRUMBS,
};

// One field no keep-list names at each level, as an integration, replay or
// app code could set it.
const EVENT_WITH_UNKNOWN_FIELDS: ErrorEvent = withUnknown(
  {
    ...EVENT_BASICS,
    fingerprint: ["{{ default }}", "N206DF", "pilot@example.org"],
    server_name: "jordan-lee-ipad",
    modules: { "jordan-lee": "1.0.0" },
    logentry: { message: "Sync failed", params: ["pilot@example.org"] },
    request: withUnknown(
      { url: "https://ops.example.org/fleet", query_string: "pilot=jordan" },
      { env: { REMOTE_USER: "jordan" } },
    ),
    exception: {
      values: [
        withUnknown(
          {
            type: "TypeError",
            value: "x is undefined",
            module: "jordan-lee",
            mechanism: { type: "generic", handled: true, data: { who: "Lee" } },
            stacktrace: {
              frames: [
                {
                  ...SCRUBBED_FRAME,
                  abs_path: `${ASSET}?pilot=jordan`,
                  context_line: "const pilot = 'Jordan Lee';",
                  pre_context: ["// N206DF"],
                  post_context: ["// pilot@example.org"],
                  module: "jordan-lee",
                },
              ],
              frames_omitted: [1, 2],
            },
          },
          { thread_id: "jordan" },
        ),
      ],
    },
    contexts: {
      device: { family: "iPad", name: "Jordan Lee’s iPad" },
      react: { componentStack: COMPONENT_STACK, props: { pilot: "Jordan" } },
    },
    debug_meta: {
      images: [
        { ...DEBUG_META.images[0], code_file: `${ASSET}?pilot=jordan` },
        { type: "wasm", debug_id: "1", code_file: "https://x/jordan.wasm" },
      ],
    },
    breadcrumbs: [
      withUnknown(
        { timestamp: 1764590391.2, category: "navigation" },
        { origin: "Jordan Lee" },
      ),
    ],
  },
  { user_report: { name: "Jordan Lee", email: "pilot@example.org" } },
);

const EVENT_WITHOUT_UNKNOWN_FIELDS: ErrorEvent = {
  ...EVENT_BASICS,
  logentry: { message: "Sync failed" },
  request: { url: "https://ops.example.org/fleet" },
  exception: {
    values: [
      {
        type: "TypeError",
        value: "x is undefined",
        mechanism: { type: "generic", handled: true },
        stacktrace: { frames: [SCRUBBED_FRAME] },
      },
    ],
  },
  contexts: {
    device: { family: "iPad" },
    react: { componentStack: COMPONENT_STACK },
  },
  breadcrumbs: [{ timestamp: 1764590391.2, category: "navigation" }],
};

function workOrderRenderError(): ErrorEvent {
  return structuredClone(RENDER_ERROR);
}

function scrubbedRenderError(): ErrorEvent {
  return structuredClone(SCRUBBED_RENDER_ERROR);
}

function withUnknown<T extends object>(
  known: T,
  unknown: Record<string, unknown>,
): T {
  return { ...known, ...unknown };
}

// The Convex client's text for a refused mutation, as it logs and throws it
// (convex/browser sync/request_manager.js and logging.js).
function convexFailure(refusal: string): string {
  return `${CONVEX_CALL} Server Error\nUncaught ConvexError: ${refusal}\n  Called by client`;
}

function errorValue(type: string, value: string): string | undefined {
  const event = scrubEvent({
    type: undefined,
    exception: { values: [{ type, value }] },
  });
  return event.exception?.values?.[0]?.value;
}
