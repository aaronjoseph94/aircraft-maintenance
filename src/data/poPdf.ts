/**
 * Responsibility: Prints a purchase order as a PDF to send to the vendor.
 * Layer: Data. Browser-side PDF document; no React.
 * Dependencies: src/data/pdfLayout.ts, src/data/pdfFont.ts,
 *   src/data/brandingImages.ts (PdfImage type), src/domain/model.ts,
 *   src/domain/organization.ts, src/domain/hiddenCharacters.ts,
 *   src/domain/purchaseOrders.ts, src/domain/recordsSettings.ts.
 *
 * The buyer block prints only what every role may read of the organization
 * (its name, postal lines and website), never its contact person: the
 * vendor's person to reach is the order's own delivery contact. Hidden
 * characters are dropped from it: a name stored before they were refused, or
 * an address field, could otherwise copy out of the PDF unlike it reads.
 */
import { paragraphPdf, type FooterBuilder, type Paragraph } from "./pdfLayout";
import { loadDejaVuFont } from "./pdfFont";
import type { PdfImage } from "./brandingImages";
import { localDate, type Snapshot } from "../domain/model";
import {
  organizationAddressLines,
  type ExportIdentity,
  type OrganizationIdentity,
} from "../domain/organization";
import { withoutHiddenCharacters } from "../domain/hiddenCharacters";
import {
  PAGE_FOOTER_CHANGES,
  pageFooterNoteLines,
  recordsOf,
} from "../domain/recordsSettings";
import {
  poStatus,
  poTotal,
  type PurchaseOrder,
} from "../domain/purchaseOrders";

const CENTS_PER_UNIT = 100;

/** Who places the order, as the PDF names it. */
export interface PurchaseOrderBuyer {
  /** The organization's name, or the install's before one is saved. */
  identity: ExportIdentity;
  /** The saved organization, from `organizationOf`; null when none. */
  organization: OrganizationIdentity | null;
  /** The logo's PNG; null prints the order without one. */
  logo: PdfImage | null;
}

type POLine = PurchaseOrder["lines"][number];
type Allocation = NonNullable<POLine["requestAllocations"]>[number];

/**
 * Lays out a purchase order: the logo, status, revision and date, the buyer,
 * vendor and delivery, each line with its amount and the parts requests it
 * fills, then shipping and the total. A draft is marked "DRAFT - NOT ISSUED".
 *
 * @param po - The purchase order.
 * @param buyer - "Buyer: <name>", then the postal lines and the website, each
 *   only when set; never a certificate number or contact person. A logo
 *   that cannot be embedded is left out.
 * @param snapshot - Holds the parts requests its lines are allocated to, and
 *   the records time zone every page's footer names with its newest changes,
 *   one line each; without it, allocations are left out and the footer says
 *   the zone is not yet known.
 * @returns The document, ready for `save()`, in DejaVu Sans so vendor
 *   names, addresses and descriptions print as entered.
 * @throws {Error} "Unable to load the PDF font. Reconnect and try again." when
 *   the font cannot be fetched, offline included.
 */
export async function poPdf(
  po: PurchaseOrder,
  buyer: PurchaseOrderBuyer,
  snapshot?: Snapshot,
) {
  const out: Paragraph[] = [
    { text: `PURCHASE ORDER ${po.number}`, bold: true },
    {
      text: `${poStatus(po)} | Revision ${po.revision} | ${localDate(po.issuedAt ?? po.createdAt)}`,
    },
  ];
  if (po.phase === "draft")
    out.push({ text: "DRAFT - NOT ISSUED", bold: true });
  out.push(
    ...buyerParagraphs(buyer),
    { text: `Vendor: ${po.vendor}`, bold: true },
    { text: po.vendorContact },
    { text: `Deliver to: ${po.shipTo}` },
    { text: `Expected delivery: ${po.expectedDate || "Not specified"}` },
  );
  for (const [i, l] of po.lines.entries())
    out.push(...listLineParagraphs(po, i, l, snapshot));
  out.push(
    { text: `Shipping: ${formatMoney(po, po.shippingCents)}` },
    { text: `Total ordered: ${formatMoney(po, poTotal(po))}`, bold: true },
    { text: po.notes },
  );
  const footer: FooterBuilder = (fitLine) =>
    pageFooterNoteLines(
      recordsOf(snapshot ?? {}),
      PAGE_FOOTER_CHANGES,
      fitLine,
    );
  return paragraphPdf(out, await loadDejaVuFont(), {
    footer,
    logo: buyer.logo ?? undefined,
  });
}

function buyerParagraphs({ identity, organization }: PurchaseOrderBuyer) {
  const postal = (organization ? organizationAddressLines(organization) : [])
    .map(shown)
    .filter(Boolean);
  const website = shown(organization?.website ?? "");
  const out: Paragraph[] = [
    { text: `Buyer: ${shown(identity.name)}`, bold: true },
  ];
  if (postal.length) out.push({ text: postal.join("\n") });
  if (website) out.push({ text: website });
  return out;
}

function shown(text: string): string {
  return withoutHiddenCharacters(text).trim();
}

function formatMoney(po: PurchaseOrder, cents: number): string {
  return `${po.currency} ${(cents / CENTS_PER_UNIT).toFixed(2)}`;
}

function listLineParagraphs(
  po: PurchaseOrder,
  i: number,
  l: POLine,
  snapshot?: Snapshot,
): Paragraph[] {
  const out: Paragraph[] = [
    { text: `${i + 1}. ${l.partNumber} - ${l.description}`, bold: true },
  ];
  if (l.sprucePart)
    out.push({
      text: `Aircraft Spruce part: ${l.sprucePart.partNumber} | Order unit: ${l.sprucePart.uom || "Verify unit"}`,
    });
  out.push({
    text: `Qty: ${l.quantity} | Unit: ${formatMoney(po, l.unitCents)} | Amount: ${formatMoney(po, l.quantity * l.unitCents)}`,
  });
  for (const a of l.requestAllocations ?? [])
    out.push(...listAllocationParagraphs(l, a, snapshot));
  if (l.cancelled) out.push({ text: `Cancelled quantity: ${l.cancelled}` });
  if (l.kind === "component")
    out.push({
      text: `Trackable component | ${l.componentType} | ${l.manufacturer} ${l.model}`,
    });
  return out;
}

// A repair line also carries the component and work from the request line.
function listAllocationParagraphs(
  l: POLine,
  a: Allocation,
  snapshot?: Snapshot,
): Paragraph[] {
  const request = snapshot?.partsRequests?.find(
    (r) => r.uuid === a.requestUuid,
  );
  const item = request?.lines.find((r) => r.uuid === a.lineUuid);
  const out: Paragraph[] = [];
  if (request)
    out.push({
      text: `Request: ${request.number} | Aircraft: ${request.aircraftRegistration || "Stock"} | Allocated: ${a.quantity}`,
    });
  if (!item || !l.repairComponentUuid) return out;
  out.push(
    {
      text: `Repair service: ${l.repairWork} | Serial: ${item.componentSerial || "Not recorded"}`,
    },
    { text: `Defect: ${item.defect}` },
    { text: `Work requested: ${item.workRequested}` },
  );
  return out;
}
