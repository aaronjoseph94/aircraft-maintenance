/**
 * Responsibility: Pins what the error-report scrubber removes from realistic
 *   Sentry events and breadcrumbs, and what it keeps for diagnosis.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/data/errorScrub.ts, @sentry/react (types only).
 *
 * Events have the shapes @sentry/react 11 builds; the extra contexts, tags
 * and breadcrumb data stand for what other code or replay could add.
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
// A link as convex/fileTokens.ts signs it: the token's payload holds the
// storage id and the file name "N206DF annual inspection.pdf".
const FILE_LINK =
  "https://x.convex.site/files/v1/v1.k1.eyJzIjoia2cyYjdkNHg5bTFxNXc4bjNyNnQweTJwNGE3czlkMWYiLCJlIjoxNzY0NTkwNzAwMDAwLCJ0IjoiYXBwbGljYXRpb24vcGRmIiwibiI6Ik4yMDZERiBhbm51YWwgaW5zcGVjdGlvbi5wZGYifQ.yOT_kzSfuK0p9TO3IJxuUXm7WyL9Otem7JR033riAUI";
const COMPONENT_STACK = "\n    at WorkOrderParts\n    at WorkOrders";
const IPAD_AGENT = "Mozilla/5.0 (iPad; CPU OS 18_1 like Mac OS X)";
const MECHANISM = { type: "auto.function.react.error_handler", handled: false };
const DEVICE_CONTEXTS = {
  browser: { name: "Mobile Safari", version: "18.1" },
  os: { name: "iPadOS", version: "18.1" },
  device: { family: "iPad" },
};

describe("scrubEvent", () => {
  it("scrubs a render error from the work-order screen", () => {
    expect(scrubEvent(workOrderRenderError())).toEqual(scrubbedRenderError());
  });

  it("keeps what diagnosis needs", () => {
    expect(scrubEvent(workOrderRenderError())).toMatchObject({
      exception: {
        values: [
          { type: "Rejection" },
          {
            type: "TypeError",
            mechanism: MECHANISM,
            stacktrace: { frames: [scrubbedFrame()] },
          },
        ],
      },
      request: { headers: { "User-Agent": IPAD_AGENT } },
      contexts: { react: { componentStack: COMPONENT_STACK } },
      tags: { installId: "acme-records" },
      breadcrumbs: [
        { category: "navigation", timestamp: 1764590391.2 },
        { category: "fetch", timestamp: 1764590393.8 },
        { category: "fetch", timestamp: 1764590395.1 },
        { category: "ui.click", timestamp: 1764590397.4 },
        { category: "console", timestamp: 1764590400.3 },
        { category: "sentry.event", timestamp: 1764590401 },
      ],
    });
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
});

describe("scrubText", () => {
  it.each([
    [
      "Sync failed for pilot@example.org and ops.lead@example.org",
      "Sync failed for [email] and [email]",
    ],
    ["N12345 is due", "[tail] is due"],
    ["Ferry N1AB with N206DF", "Ferry [tail] with [tail]"],
    ["NO change: N0 and Navigate stay", "NO change: N0 and Navigate stay"],
    [`Aircraft ${AIRCRAFT_UUID} not found`, "Aircraft [id] not found"],
    [`Missing document ${WORK_ORDER_ID}`, "Missing document [id]"],
    [
      "Cannot read properties of undefined (reading 'hobbs')",
      "Cannot read properties of undefined (reading 'hobbs')",
    ],
    ['Description "Left main gear shimmy" is', 'Description "[text]" is'],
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
  ])("scrubs %j", (text, scrubbed) => {
    expect(scrubText(text)).toBe(scrubbed);
  });

  it("removes quoted text of any length, and the quoted text after it", () => {
    const description = "Left main gear shimmies on taxi. ".repeat(8);

    expect(
      scrubText(`Card “${description}”, "", "${description}", "short note"`),
    ).toBe(`Card “[text]”, "", "[text]", "[text]"`);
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
    [FILE_LINK, "https://x.convex.site/files/v1/:id"],
    [ASSET, ASSET],
    [`/a/${"b".repeat(64)}/c/${"d".repeat(65)}`, `/a/${"b".repeat(64)}/c/:id`],
  ])("scrubs %s", (url, scrubbed) => {
    expect(scrubPath(url)).toBe(scrubbed);
  });
});

function workOrderRenderError(): ErrorEvent {
  return {
    type: undefined,
    event_id: "4c1f9a7e2b8d4e6f9a0b1c2d3e4f5a6b",
    timestamp: 1764590402.517,
    level: "error",
    platform: "javascript",
    environment: "production",
    user: {
      id: "j57a8kd2m4x9w1n5r3t6y0p2a8s4d7f1",
      email: "pilot@example.org",
      ip_address: "{{auto}}",
    },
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
              {
                ...scrubbedFrame(),
                vars: { description: "Left main gear shimmy" },
              },
            ],
          },
        },
      ],
    },
    contexts: {
      react: { componentStack: COMPONENT_STACK },
      ...DEVICE_CONTEXTS,
      culture: { locale: "en-US", timezone: "America/Denver" },
      workOrder: { number: "WO-1042", aircraft: "N206DF" },
    },
    tags: { installId: "acme-records", aircraft: "N206DF" },
    breadcrumbs: [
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
    ],
  };
}

function scrubbedRenderError(): ErrorEvent {
  return {
    type: undefined,
    event_id: "4c1f9a7e2b8d4e6f9a0b1c2d3e4f5a6b",
    timestamp: 1764590402.517,
    level: "error",
    platform: "javascript",
    environment: "production",
    request: {
      url: "https://ops.example.org/work-orders/:id",
      headers: { "User-Agent": IPAD_AGENT },
    },
    transaction: "/work-orders/:id",
    exception: {
      values: [
        {
          type: "Rejection",
          value:
            "Add vendor “[text]” using Quick add or Add vendor before saving.",
        },
        {
          type: "TypeError",
          value: `Cannot read properties of undefined (reading 'hobbs') for [tail] "[text]"`,
          mechanism: MECHANISM,
          stacktrace: { frames: [scrubbedFrame()] },
        },
      ],
    },
    contexts: {
      react: { componentStack: COMPONENT_STACK },
      ...DEVICE_CONTEXTS,
    },
    tags: { installId: "acme-records" },
    breadcrumbs: [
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
        message:
          "Rejection: Job card “[text]” depends on a card selected for deletion.",
      },
    ],
  };
}

function scrubbedFrame() {
  return {
    filename: ASSET,
    function: "WorkOrderParts",
    lineno: 1,
    colno: 48213,
    in_app: true,
  };
}
