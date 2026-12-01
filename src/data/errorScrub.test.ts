/**
 * Responsibility: Pins what the error-report scrubber removes from realistic
 *   Sentry events and breadcrumbs, and what it keeps for diagnosis.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/data/errorScrub.ts, @sentry/react (types only).
 *
 * Events have the shapes @sentry/react 11 builds; the extra fields stand for
 * what other code, replay or a later SDK could add. Most free-text inputs are
 * the leak probes of the module's two privacy reviews.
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
// 50 base64url characters holding {"n":"Dana Whitfield","t":"N206DF.."}.
const BASE64_SEGMENT = "eyJuIjoiRGFuYSBXaGl0ZmllbGQiLCJ0IjoiTjIwNkRGLi4ifQ";
// The longest segment scrubPath keeps: 64 characters that no id rule matches.
const LONGEST_NAME = `${"b".repeat(39)}.${"c".repeat(24)}`;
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
// The page the engine-value events come from; errorValue() sets it.
const PAGE = "https://ops.example.org/fleet";
const ENGINE_VALUES: (readonly [string, string, string])[] = [
  [
    "TypeError",
    "Cannot create property 'x' on string 'Left main gear shimmy reported by Dana Whitfield'",
    "Cannot create property '[value]'",
  ],
  [
    "InvalidCharacterError",
    "Failed to execute 'add' on 'DOMTokenList': The token provided ('Dana Whitfield') contains HTML space characters, which are not valid in tokens.",
    "Failed to execute '[value]') contains HTML space characters, which are not valid in tokens.",
  ],
  [
    "InvalidCharacterError",
    "Failed to execute 'createElement' on 'Document': The tag name provided ('Dana Whitfield') is not a valid name.",
    "Failed to execute '[value]') is not a valid name.",
  ],
  [
    "SyntaxError",
    "Failed to execute 'querySelector' on 'Document': '#N206DF 1' is not a valid selector.",
    "Failed to execute '[value]' is not a valid selector.",
  ],
  [
    "TypeError",
    "Failed to fetch dynamically imported module: https://ops.example.org/assets/MaintenanceCsvImport-DdK3a9xQ.js",
    "Failed to fetch dynamically imported module: https://ops.example.org/assets/MaintenanceCsvImport-DdK3a9xQ.js",
  ],
  [
    "TypeError",
    "Failed to fetch dynamically imported module: https://cdn.other.example/Jordan-Lee/x.js",
    "Failed to fetch dynamically imported module: https://cdn.other.example",
  ],
  [
    "TypeError",
    "Failed to fetch dynamically imported module: https://ops.example.org/aircraft/C-GABC/assets/x.js",
    "Failed to fetch dynamically imported module: https://ops.example.org",
  ],
  [
    "TypeError",
    "Failed to fetch https://ops.example.org/assets/x.js?owner=Dana",
    "Failed to fetch https://ops.example.org",
  ],
  [
    "TypeError",
    `Failed to fetch http://ops.example.org/aircraft/${AIRCRAFT_UUID}?pilot=dana`,
    "Failed to fetch http://ops.example.org",
  ],
  [
    "TypeError",
    "Save failed: Uncaught ConvexError: N206DF is grounded: Open discrepancy: Left main gear shimmy reported by Dana Whitfield.",
    "Save failed: Uncaught ConvexError: [refusal]",
  ],
  [
    "TypeError",
    `${CONVEX_CALL} Server Error\nUncaught ConvexError: Insufficient stock for 3041-A2.\n  Called by client`,
    `${CONVEX_CALL} [refusal]`,
  ],
  [
    "QuotaExceededError",
    "The quota has been exceeded.",
    "The quota has been exceeded.",
  ],
];
const CLICK_TARGETS: (readonly [string, string | undefined])[] = [
  [
    'button[aria-label="Clear initial limit on AD 2020-12-34: Inspect bolt [AN3 3/8"] torque per Dana Whitfield"]',
    "button",
  ],
  ['span[title="See ["Fig 3"] Left main gear shimmy, Jordan Lee"]', "span"],
  [
    'button.btn[aria-label="Close work order WO-1042 for N206DF"][type="button"]',
    "button.btn",
  ],
  ['button[aria-label="Close"] > dana whitfield"]', "button"],
  ['button[title="Note "a > li.dana-whitfield[x="1"]"]', "button"],
  [
    `div.card > form[name="squawk"] > textarea#notes-${AIRCRAFT_UUID}[name="notes"]`,
    "div.card > form > textarea#notes-[id]",
  ],
  ["<unknown>", undefined],
  [`div#${"a".repeat(257)}`, undefined],
  [`${"div > ".repeat(5)}button`, "div > div > div > div > div"],
  ["li#aircraft-[id]-row > button", "li#aircraft-[id]-row > button"],
  ["span.[tail] > button", "span.[tail] > button"],
  ["button#[email]", "button#[email]"],
  ["div.[token] > button", "div.[token] > button"],
];

describe("scrubEvent", () => {
  it("scrubs a render error from the work-order screen", () => {
    expect(scrubEvent(workOrderRenderError())).toEqual(scrubbedRenderError());
  });

  it("keeps what diagnosis needs", () => {
    expect(scrubEvent(workOrderRenderError())).toMatchObject({
      release: "8f3a1c2",
      environment: "production",
      sdk: { name: "sentry.javascript.react", version: "11.10.0" },
      exception: {
        values: [
          { type: "Rejection" },
          {
            type: "TypeError",
            value: "Cannot read properties of undefined (reading '[value]'",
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

  it("drops values of the wrong type and null entries instead of throwing", () => {
    expect(scrubEvent(MALFORMED_EVENT)).toEqual(MALFORMED_EVENT_SCRUBBED);
  });

  it("replaces a reported message and its parameters", () => {
    expect(
      scrubEvent({
        type: undefined,
        message: "Sync failed for Jordan Lee on N206DF",
        logentry: {
          message: "Sync failed for %s on %s",
          params: ["Jordan Lee", "N206DF"],
        },
      }),
    ).toEqual({
      type: undefined,
      message: "[text]",
      logentry: { message: "[text]", params: ["[text]", "[text]"] },
    });
  });

  it.each(REFUSALS)(
    "replaces a ConvexError's refusal, keeping the function: %s",
    (refusal) => {
      expect(errorValue("ConvexError", convexFailure(refusal))).toBe(
        `${CONVEX_CALL} [refusal]`,
      );
    },
  );

  it.each(REFUSALS)("replaces a Rejection's text: %s", (refusal) => {
    expect(errorValue("Rejection", refusal)).toBe("[refusal]");
  });

  it.each([
    ["Error", "Could not open the logbook of Jordan Lee"],
    [
      "Error",
      "N206DF is grounded: Open discrepancy: Left main gear shimmy reported by Dana Whitfield.",
    ],
    [
      "UnhandledRejection",
      "Non-Error promise rejection captured with value: Dana Whitfield shimmy",
    ],
    ["AggregateError", "2 syncs failed for Dana Whitfield"],
    ["ZodError", '[{"path":["tail"],"message":"N206DF is taken"}]'],
  ])("replaces the whole value of a %s: %s", (type, value) => {
    expect(errorValue(type, value)).toBe("[text]");
  });

  it.each([
    [
      "Error",
      "[CONVEX Q(aircraft:status)] [Request ID: 8f3a1c2b9d4e5f60] Server Error\n  Called by client",
      "[CONVEX Q(aircraft:status)] [Request ID: 8f3a1c2b9d4e5f60] [refusal]",
    ],
    [
      "ConvexError",
      "[CONVEX A(manuals:finishUpload)] [Request ID: 0a1b2c3d4e5f6071] Server Error\nUncaught ConvexError: The manual for N206DF is too large.\n  Called by client",
      "[CONVEX A(manuals:finishUpload)] [Request ID: 0a1b2c3d4e5f6071] [refusal]",
    ],
    [
      "Error",
      "[CONVEX ?(aircraft:status)] Server Error for Jordan Lee",
      "[CONVEX ?(aircraft:status)] [refusal]",
    ],
  ])(
    "keeps only the Convex function and request id of a %s: %j",
    (type, value, scrubbed) => {
      expect(errorValue(type, value)).toBe(scrubbed);
    },
  );

  it.each(ENGINE_VALUES)(
    "keeps an engine %s message with its values replaced: %j",
    (type, value, scrubbed) => {
      expect(errorValue(type, value)).toBe(scrubbed);
    },
  );

  it("keeps the links between a cause, a group and their members", () => {
    expect(scrubEvent(LINKED_ERRORS)).toEqual(LINKED_ERRORS_SCRUBBED);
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

  it("gives the same event on a second pass, for every fixture event", () => {
    for (const event of fixtureEvents()) {
      const once = scrubEvent(event);
      expect(scrubEvent(once)).toEqual(once);
    }
  });
});

describe("scrubBreadcrumb", () => {
  it.each(["ui.click", "ui.keypress"])(
    "keeps a %s selector's tags, ids and classes, not its attributes or data",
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
        message: "li#aircraft-[id]-row > button",
      });
    },
  );

  it("replaces an id inside a navigation segment in place", () => {
    const crumb: Breadcrumb = {
      category: "navigation",
      data: { from: "/fleet", to: `/files/scan-${AIRCRAFT_UUID}` },
    };

    expect(scrubBreadcrumb(crumb)).toEqual({
      category: "navigation",
      data: { from: "/fleet", to: "/files/scan-[id]" },
    });
  });

  it.each(CLICK_TARGETS)(
    "reduces the click target %j to %j",
    (selector, reduced) => {
      expect(
        scrubBreadcrumb({ category: "ui.click", message: selector }),
      ).toEqual({ category: "ui.click", message: reduced });
    },
  );

  it.each([
    ["unescaped attributes", `button${'[a="'.repeat(250_000)}`],
    ["closed attributes", `button${'[aria-label="Close"]'.repeat(50_000)}`],
    ["an unclosed value", `button[aria-label="${"x".repeat(1_000_000)}`],
    ["nested elements", `${"div.card > ".repeat(90_000)}button`],
    ["a long id", `div#${"a".repeat(1_000_000)}`],
  ])("reduces a 1 MB selector of %s in linear time", (_shape, selector) => {
    const started = performance.now();

    scrubBreadcrumb({ category: "ui.click", message: selector });

    expect(performance.now() - started).toBeLessThan(SELECTOR_BUDGET_MS);
  });

  it("drops typing breadcrumbs", () => {
    expect(
      scrubBreadcrumb({
        category: "ui.input",
        message: 'input[name="description"]',
      }),
    ).toBeNull();
  });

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

  it("keeps a data: URL's media type only", () => {
    expect(
      scrubBreadcrumb({
        category: "fetch",
        data: { method: "GET", url: "data:text/plain,Dana Whitfield shimmy" },
      }),
    ).toEqual({
      category: "fetch",
      data: { method: "GET", url: "data:text/plain" },
    });
  });

  it.each([
    ["custom.Jordan Lee", "custom"],
    ["ui.slowClickDetected", "custom"],
  ])(
    "renames the category %j to %j and keeps only its addresses",
    (category, renamed) => {
      const crumb: Breadcrumb = {
        category,
        message: 'button[aria-label="Close work order WO-1042 for N206DF"]',
        data: {
          url: `https://ops.example.org/work-orders/${WORK_ORDER_ID}?tab=parts`,
          node: { tagName: "button", textContent: "Close N206DF" },
          clickCount: 1,
        },
      };

      expect(scrubBreadcrumb(crumb)).toEqual({
        category: renamed,
        message: "[text]",
        data: { url: "https://ops.example.org/work-orders/:id" },
      });
    },
  );

  it.each([
    ...REFUSALS.map(convexFailure),
    "Error: N206DF is grounded: Open discrepancy: Left main gear shimmy reported by Dana Whitfield.",
    "%c[CONVEX Q(aircraft:status)] [LOG] color:rgb(0, 145, 255) 'Status for Jordan Lee'",
  ])("keeps only the level of a console line: %s", (line) => {
    const crumb: Breadcrumb = {
      timestamp: 1764590400.3,
      category: "console",
      level: "error",
      message: line,
      data: {
        arguments: [line],
        logger: "console",
        url: "https://ops.example.org/fleet",
      },
    };

    expect(scrubBreadcrumb(crumb)).toEqual({
      timestamp: 1764590400.3,
      category: "console",
      level: "error",
    });
  });

  it.each([
    [
      "ConvexError: [CONVEX Q(aircraft:status)] [Request ID: 8f3a1c2b9d4e5f60] [refusal]",
      "ConvexError: [CONVEX Q(aircraft:status)] [Request ID: 8f3a1c2b9d4e5f60] [refusal]",
    ],
    [
      "TypeError: Cannot read properties of undefined (reading 'hobbs')",
      "TypeError: Cannot read properties of undefined (reading '[value]')",
    ],
    ["Error: Could not open the logbook of Jordan Lee", "Error: [text]"],
    [
      "TypeError: Save failed: Uncaught ConvexError: N206DF is grounded: Open discrepancy: Left main gear shimmy reported by Dana Whitfield.",
      "TypeError: Save failed: Uncaught ConvexError: [refusal]",
    ],
    ["Opened the logbook of Jordan Lee", "[text]"],
  ])(
    "scrubs an earlier event's description %j as its value",
    (description, scrubbed) => {
      expect(
        scrubBreadcrumb({ category: "sentry.event", message: description }),
      ).toEqual({ category: "sentry.event", message: scrubbed });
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
      "Cannot read properties of undefined (reading '[value]')",
    ],
    [
      `can't access property "x", y is undefined`,
      `can't access property "[value]", y is undefined`,
    ],
    ["Can’t find variable: hobbs", "Can’t find variable: hobbs"],
    ['Description "Left main gear shimmy" is', 'Description "[value]" is'],
    ['Set "x" here', 'Set "[value]" here'],
    [
      "Add vendor “Hangar Supply Co.” using Quick add",
      "Add vendor “[value]” using Quick add",
    ],
    [
      `Failed to load https://ops.example.org/aircraft/${AIRCRAFT_UUID}?search=left+main+gear`,
      "Failed to load https://ops.example.org",
    ],
    [
      "Save failed: Uncaught ConvexError: Insufficient stock for 3041-A2.",
      "Save failed: Uncaught ConvexError: [refusal]",
    ],
    ["Rejection: N206DF is grounded", "Rejection: [refusal]"],
    [
      "Failed to load /search?q=Jordan%20Lee&tail=N206DF",
      "Failed to load /search",
    ],
    [`Download failed: ${FILE_LINK}`, "Download failed: https://x.convex.site"],
    [
      `Failed to fetch /files/v1/${FILE_TOKEN}`,
      "Failed to fetch /files/v1/v1.k1.[token].[token]",
    ],
    [FILE_TOKEN, "v1.k1.[token].[token]"],
  ])("scrubs %j", (text, scrubbed) => {
    expect(scrubText(text)).toBe(scrubbed);
  });

  it.each([
    [
      'The inspection "Torque 3/8" bolts, per Jordan Lee" on N206DF is linked…',
      'The inspection "[value]',
    ],
    [
      "Add vendor “The “Hangar” Shop of Jordan Lee” using Quick add…",
      "Add vendor “[value]” using Quick add…",
    ],
    [
      '{"note":"Replaced 3/8\\" bolt for Jordan Lee","aircraft":"N206DF"}',
      '{"[value]',
    ],
    ['Add vendor “Jordan Lee Aviation" using Quick add', "Add vendor “[value]"],
    ['Squawk “Jordan said "loose” on taxi" again', "Squawk “[value]” again"],
    ["Remark ‘Jordan’s bolt’ noted", "Remark ‘[value]’ noted"],
    ["Remark ‘Dana’s left main gear shimmy noted", "Remark ‘[value]"],
    ["Note «Jordan Lee» filed", "Note «[value]» filed"],
    ["Vendor „Jordan Lee“ added", "Vendor „[value]"],
    ["Vendor ‹Jordan Lee› added", "Vendor ‹[value]› added"],
    ["Vendor 「Jordan Lee」 added", "Vendor 「[value]」 added"],
    [
      "Event `ErrorEvent` captured as exception with message `Uncaught Error: page 3 of Jordan Lee logbook`",
      "Event `[value]`",
    ],
  ])(
    "replaces from the first opening quote to the last closing one: %j",
    (text, scrubbed) => {
      expect(scrubText(text)).toBe(scrubbed);
    },
  );

  it.each([
    [
      "Failed to load data:text/plain,Dana%20Whitfield",
      "Failed to load data:text/plain",
    ],
    [
      "Bad image data:image/png;base64,iVBORw0KGgo at load",
      "Bad image data:image/png at load",
    ],
    ["Bad DATA:text/html,<b>N206DF</b> here", "Bad DATA:text/html here"],
    ["Bad data:,Jordan%20Lee", "Bad data:"],
    ["Bad data:Jordan_Lee,x", "Bad data:"],
    ["Missing data: see the log", "Missing data: see the log"],
  ])("keeps only a data: address's media type: %j", (text, scrubbed) => {
    expect(scrubText(text)).toBe(scrubbed);
  });

  it("replaces quoted text of any length, and the quoted text after it", () => {
    const description = "Left main gear shimmies on taxi. ".repeat(8);

    expect(
      scrubText(`Card “${description}”, "", "${description}", "short note"`),
    ).toBe("Card “[value]”");
  });

  it.each([
    ["a same-origin chunk", ASSET, "https://ops.example.org", ASSET],
    ["a chunk, page unknown", ASSET, undefined, "https://ops.example.org"],
    [
      "a cross-origin chunk",
      "https://cdn.other.example/assets/x.js",
      "https://ops.example.org",
      "https://cdn.other.example",
    ],
    [
      "a same-origin route",
      `https://ops.example.org/aircraft/${AIRCRAFT_UUID}`,
      "https://ops.example.org",
      "https://ops.example.org",
    ],
    [
      "a path leaving /assets/",
      "https://ops.example.org/assets/../aircraft/C-GABC",
      "https://ops.example.org",
      "https://ops.example.org",
    ],
    [
      "a URL with credentials",
      "https://jordan:hunter2@ops.example.org/assets/x.js",
      "https://ops.example.org",
      "https://ops.example.org",
    ],
  ])("keeps %s as %j", (_case, url, origin, kept) => {
    expect(scrubText(`Failed to fetch ${url}`, origin)).toBe(
      `Failed to fetch ${kept}`,
    );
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
    ["data:application/pdf;base64,JVBERi0xLjQK", "data:application/pdf"],
    [FILE_LINK, "https://x.convex.site/files/v1/:id"],
    [ASSET, ASSET],
    [`/a/${LONGEST_NAME}/c/${"d".repeat(65)}`, `/a/${LONGEST_NAME}/c/:id`],
  ])("scrubs %s", (url, scrubbed) => {
    expect(scrubPath(url)).toBe(scrubbed);
  });

  it.each([
    [`/files/report-${AIRCRAFT_UUID}.pdf`, "/files/report-[id].pdf"],
    [`/work-orders/wo-${WORK_ORDER_ID}`, "/work-orders/wo-[id]"],
    ["/aircraft/N206DF-logbook", "/aircraft/[tail]-logbook"],
    [`/files/${BASE64_SEGMENT}`, "/files/[token]"],
    [`/a/${"b".repeat(64)}`, "/a/[token]"],
    ["/fleet/N0-logbook", "/fleet/N0-logbook"],
  ])("replaces the ids inside a segment of %s in place", (url, scrubbed) => {
    expect(scrubPath(url)).toBe(scrubbed);
  });

  it.each([
    ["data:Jordan Lee", "data:"],
    ["DATA:image/png;base64,iVBORw0KGgo", "DATA:image/png"],
  ])("keeps a data: URL's media type only: %j", (url, scrubbed) => {
    expect(scrubPath(url)).toBe(scrubbed);
  });
});

// The 40,000-character token took 0.9 s with the old email rule, whose time
// grew with the square of the length; a linear scrub takes a few ms.
const LINEAR_TIME_BUDGET_MS = 250;
// The old attribute regex took 42 s on the 1 MB "[a=" input.
const SELECTOR_BUDGET_MS = 100;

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
    timestamp: 1764590397.9,
    category: "ui.click",
    message: `li#aircraft-${AIRCRAFT_UUID}-row > button[title="Sign off as Dana Whitfield"]`,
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
  { timestamp: 1764590397.4, category: "ui.click", message: "button.btn" },
  {
    timestamp: 1764590397.9,
    category: "ui.click",
    message: "li#aircraft-[id]-row > button",
  },
  { timestamp: 1764590400.3, category: "console", level: "warning" },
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
        value: "Cannot read properties of undefined (reading '[value]'",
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
    sdk: {
      name: "sentry.javascript.react",
      version: "11.10.0",
      integrations: ["Breadcrumbs"],
      packages: [{ name: "npm:@sentry/react", version: "11.10.0" }],
      settings: { infer_ip: "never" },
    },
    fingerprint: ["{{ default }}", "N206DF", "pilot@example.org"],
    server_name: "jordan-lee-ipad",
    modules: { "jordan-lee": "1.0.0" },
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
        { timestamp: 1764590391.2, category: "custom.Jordan Lee" },
        { origin: "Jordan Lee" },
      ),
    ],
  },
  { user_report: { name: "Jordan Lee", email: "pilot@example.org" } },
);

const EVENT_WITHOUT_UNKNOWN_FIELDS: ErrorEvent = {
  ...EVENT_BASICS,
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
  breadcrumbs: [{ timestamp: 1764590391.2, category: "custom" }],
};

// Built from JSON, as the SDK's types forbid these shapes.
const MALFORMED_EVENT: ErrorEvent = JSON.parse(
  JSON.stringify({
    message: 42,
    transaction: 7,
    sdk: { name: "sentry.javascript.react", version: 11, note: "Jordan Lee" },
    tags: { installId: { pilot: "Jordan Lee" } },
    contexts: { browser: { name: { pilot: "Jordan Lee" }, version: "18.1" } },
    request: { url: ["/fleet"], headers: { "User-Agent": 42 } },
    exception: {
      values: [
        null,
        {
          type: "TypeError",
          value: null,
          mechanism: { type: { pilot: "Jordan Lee" }, handled: "yes" },
          stacktrace: { frames: [null, { function: { x: 1 }, colno: 4 }] },
        },
      ],
    },
    breadcrumbs: [
      null,
      { category: "console", message: 5, data: null, level: 3, timestamp: "t" },
    ],
    debug_meta: { images: [null, { type: "sourcemap", code_file: 42 }] },
  }),
);

const MALFORMED_EVENT_SCRUBBED: ErrorEvent = {
  type: undefined,
  sdk: { name: "sentry.javascript.react" },
  tags: {},
  contexts: { browser: { version: "18.1" } },
  request: {},
  exception: {
    values: [{ type: "TypeError", stacktrace: { frames: [{ colno: 4 }] } }],
  },
  breadcrumbs: [{ category: "console" }],
  debug_meta: { images: [] },
};

// A rejected Promise.any: the group, its member and the member's cause, as
// the SDK's LinkedErrors integration lists them.
const LINKED_ERRORS: ErrorEvent = {
  type: undefined,
  exception: {
    values: [
      {
        type: "Error",
        value: "Lookup failed for Jordan Lee",
        mechanism: {
          type: "chained",
          source: "cause",
          exception_id: 2,
          parent_id: 1,
        },
      },
      {
        type: "TypeError",
        value: "Cannot read properties of null (reading 'tail')",
        mechanism: {
          type: "chained",
          source: "errors[0]",
          exception_id: 1,
          parent_id: 0,
        },
      },
      {
        type: "AggregateError",
        value: "2 syncs failed for Dana Whitfield",
        mechanism: {
          type: "onunhandledrejection",
          handled: false,
          is_exception_group: true,
          exception_id: 0,
        },
      },
    ],
  },
};

const LINKED_ERRORS_SCRUBBED: ErrorEvent = {
  type: undefined,
  exception: {
    values: [
      { ...LINKED_ERRORS.exception?.values?.[0], value: "[text]" },
      {
        ...LINKED_ERRORS.exception?.values?.[1],
        value: "Cannot read properties of null (reading '[value]')",
      },
      { ...LINKED_ERRORS.exception?.values?.[2], value: "[text]" },
    ],
  },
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
    request: { url: PAGE },
    exception: { values: [{ type, value }] },
  });
  return event.exception?.values?.[0]?.value;
}

function fixtureEvents(): ErrorEvent[] {
  return [
    workOrderRenderError(),
    structuredClone(EVENT_WITH_UNKNOWN_FIELDS),
    structuredClone(MALFORMED_EVENT),
    structuredClone(LINKED_ERRORS),
    probeEvent(),
  ];
}

// The inputs of the value and click tables in one event.
function probeEvent(): ErrorEvent {
  const refusals = REFUSALS.map((refusal) => ["ConvexError", refusal] as const);
  return {
    type: undefined,
    request: { url: PAGE },
    exception: {
      values: [...ENGINE_VALUES, ...refusals].map(([type, value]) => ({
        type,
        value,
      })),
    },
    breadcrumbs: CLICK_TARGETS.map(([message]) => ({
      category: "ui.click",
      message,
    })),
  };
}
