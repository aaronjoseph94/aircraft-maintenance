/**
 * Responsibility: Pins what the parts request PDF prints for orders, repair
 *   orders and packing slips: the organization's name first, text outside
 *   Latin-1 as entered, and the records time zone notes at the foot of
 *   every page.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/data/partsRequestPdf.ts, src/data/demo.ts,
 *   src/data/tablePdf.ts, src/domain (recordsSettings, organization,
 *   productIdentity), tests/fixtures (pdfText, pdfRuns, recordsSettings,
 *   organizationMaximums).
 */
// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { requestPdf } from "./partsRequestPdf";
import { demoSnapshot } from "./demo";
import {
  pdfBoldRuns,
  pdfLines,
  serveDejaVuFont,
} from "../../tests/fixtures/pdfText";
import type { PartsRequest, RequestPurchase } from "../domain/partsRequests";
import {
  PAGE_FOOTER_CHANGES,
  pageFooterNoteLines,
} from "../domain/recordsSettings";
import {
  EDGE_SLACK_MM,
  expectApart,
  expectFooterChange,
  pageRuns,
  PARAGRAPH_MARGIN_MM,
  zoneNoteRuns,
} from "../../tests/fixtures/pdfRuns";
import { MAX_RECORDS, withRecords } from "../../tests/fixtures/recordsSettings";
import { MAX_NAME, WIDE_NAME } from "../../tests/fixtures/organizationMaximums";
import { exportIdentity, type ExportIdentity } from "../domain/organization";
import { PRODUCT_NAME } from "../domain/productIdentity";
import { MISSING_GLYPH_NOTE } from "./tablePdf";

const HEADING_PT = 12;
const SKYLINE: ExportIdentity = {
  name: "Skyline Air Charter",
  certificateNumber: "SKY123",
};
// The zone line, 3 changes of one line each, where the full list is, and the
// change log: the footer's budget at the maximum.
const FOOTER_NOTE_LINES = 6;

beforeEach(serveDejaVuFont);
afterEach(() => vi.unstubAllGlobals());

// Each printed line on a line of its own, so "\nX\n" matches a whole line.
const printed = async (doc: Parameters<typeof pdfLines>[0]) =>
  `\n${(await pdfLines(doc)).join("\n")}\n`;

function request(over: Partial<PartsRequest> = {}): PartsRequest {
  return {
    uuid: "req",
    number: "PR-1",
    mode: "parts",
    shipFrom: "FROM-ADDRESS",
    billTo: "BILL-ADDRESS",
    engineer: "",
    lines: [
      {
        uuid: "line",
        partNumber: "PN-1",
        description: "Pump",
        quantity: 1,
        componentTSN: 3600 * 12.34,
        componentTSO: null,
        quotedCents: 12345,
      },
    ],
    ...over,
  } as PartsRequest;
}

function purchase(purchasedBy: string): RequestPurchase {
  return {
    requestUuid: "req",
    lineUuid: "line",
    poUuid: "po",
    number: "PO-7",
    phase: "",
    quantity: 1,
    received: 0,
    shipped: 0,
    expectedDate: "",
    purchasedDate: "",
    purchasedBy,
  };
}

it("prints the order with each line's purchases, naming the buyer", async () => {
  const s = demoSnapshot();
  s.partsRequestPurchases = [purchase(s.user.id), purchase("former-user")];
  const output = await printed(
    await requestPdf(request(), s, "request", SKYLINE),
  );
  expect(output).toContain("\nPARTS ORDER REQUEST PR-1\n");
  expect(output).toContain("Purchase orders: PO-7\n");
  expect(output).toContain(
    `\nPO-7 | Qty 1 | Received 0 | Purchased Pending by ${s.user.name}\n`,
  );
  expect(output).toContain("by former-user\n");
  expect(output).not.toContain("FROM-ADDRESS");
  expect(output).not.toContain("Repair tag");
});

it("adds the ship-from and bill-to addresses to a packing slip", async () => {
  const output = await printed(
    await requestPdf(request(), demoSnapshot(), "packing", SKYLINE),
  );
  expect(output).toContain("\nPACKING SLIP PR-1\n");
  expect(output).toContain("\nFrom: FROM-ADDRESS\n");
  expect(output).toContain("\nBill to: BILL-ADDRESS\n");
});

it("prints a repair tag, component times and cost for each repair line", async () => {
  const output = await printed(
    await requestPdf(
      request({ mode: "repair", currency: "USD" }),
      demoSnapshot(),
      "request",
      SKYLINE,
    ),
  );
  expect(output).toContain("\nREPAIR ORDER / TAG PR-1\n");
  expect(output).toContain(
    "\nRepair tag: PR-1-1 | Serial / batch: Not recorded\n",
  );
  expect(output).toContain("\nTSN: 12.3 h | TSO: Not recorded h\n");
  expect(output).toContain("Estimated cost: USD 123.45\n");
});

it("prints a vendor and description outside Latin-1 as entered", async () => {
  const r = request({ vendor: "Łódź Aero" });
  r.lines[0].description = "Bolt ⅜ in ≥ 10 kΩ";
  const output = await printed(
    await requestPdf(r, demoSnapshot(), "request", SKYLINE),
  );
  expect(output).toContain("Łódź Aero");
  expect(output).toContain("Bolt ⅜ in ≥ 10 kΩ");
});

describe("the organization's name", () => {
  it("opens every kind of request in bold, never with the certificate number", async () => {
    for (const kind of ["request", "packing"] as const) {
      const pdf = await requestPdf(request(), demoSnapshot(), kind, SKYLINE);
      const [first] = await pageRuns(pdf);
      expect(first).toMatchObject({ text: SKYLINE.name, size: HEADING_PT });
      expect((await pdfBoldRuns(pdf))[0]).toBe(SKYLINE.name);
      const output = await printed(pdf);
      expect(output).not.toContain("SKY123");
      expect(output).not.toContain(PRODUCT_NAME);
    }
  });

  it("is the config's appName before the profile arrives", async () => {
    const identity = exportIdentity({}, "Ridgeline Ops");
    const pdf = await requestPdf(
      request(),
      demoSnapshot(),
      "request",
      identity,
    );
    expect((await pdfLines(pdf))[0]).toBe("Ridgeline Ops");
  });

  it("drops hidden characters and prints a control as a space", async () => {
    const identity = { name: "Sky\u0085line \u202Eria\u202C\u200B Air" };
    const pdf = await requestPdf(
      request(),
      demoSnapshot(),
      "request",
      identity,
    );
    expect((await pdfLines(pdf))[0]).toBe("Sky line ria Air");
  });

  it("wraps the widest name inside the margins, whole", async () => {
    for (const name of [MAX_NAME, WIDE_NAME]) {
      const pdf = await requestPdf(request(), demoSnapshot(), "request", {
        name,
      });
      const runs = await pageRuns(pdf);
      expectApart(runs);
      const width = pdf.internal.pageSize.getWidth();
      for (const run of runs)
        expect(run.right).toBeLessThanOrEqual(
          width - PARAGRAPH_MARGIN_MM + EDGE_SLACK_MM,
        );
      // A wrap drops the space it breaks at; the widest name has none.
      const title = runs.findIndex((run) => run.text.startsWith("PARTS"));
      const heading = runs.slice(0, title);
      const unspaced = (text: string) => text.replaceAll(" ", "");
      expect(unspaced(heading.map((run) => run.text).join(""))).toBe(
        unspaced(name),
      );
    }
  });

  it("says what a box means when the name has a character the font lacks", async () => {
    const pdf = await requestPdf(request(), demoSnapshot(), "request", {
      name: "Skyline 東京",
    });
    const lines = await pdfLines(pdf);
    expect(lines[0]).toBe("Skyline □□");
    expect(lines.at(-1)).toBe(MISSING_GLYPH_NOTE);
  });
});

describe("the records time zone", () => {
  // Enough lines to run the request onto a second page.
  function longRequest(): PartsRequest {
    const r = request();
    return { ...r, lines: Array.from({ length: 30 }, () => r.lines[0]) };
  }

  it("ends every page with compact zone notes, at the maximum", async () => {
    const s = withRecords(demoSnapshot(), MAX_RECORDS);
    const pdf = await requestPdf(longRequest(), s, "request", SKYLINE);
    const notes = pageFooterNoteLines(MAX_RECORDS, PAGE_FOOTER_CHANGES);
    expect(pdf.getNumberOfPages()).toBeGreaterThan(1);
    const width = pdf.internal.pageSize.getWidth();
    for (let page = 1; page <= pdf.getNumberOfPages(); page++) {
      const runs = await pageRuns(pdf, page);
      expectApart(runs);
      const footer = zoneNoteRuns(runs).map((run) => run.text);
      expect(footer).toHaveLength(FOOTER_NOTE_LINES);
      expect(footer[0]).toBe(notes[0]);
      // Each change is cut to one line that still shows its reason's start.
      footer
        .slice(1, 4)
        .forEach((change, i) => expectFooterChange(change, notes[i + 1]));
      expect(footer.slice(4)).toEqual(notes.slice(4));
      for (const run of runs)
        expect(run.right).toBeLessThanOrEqual(
          width - PARAGRAPH_MARGIN_MM + EDGE_SLACK_MM,
        );
    }
  });

  it("says the zone is not yet known without a profile", async () => {
    const output = await printed(
      await requestPdf(request(), demoSnapshot(), "request", SKYLINE),
    );
    expect(output).toContain(
      "\nRecords time zone: not yet known on this device\n",
    );
  });
});
