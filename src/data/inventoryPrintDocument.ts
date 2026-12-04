/**
 * Responsibility: Builds the printable HTML for an inventory label or a
 *   component removal tag, sized for a 2-inch-wide label printer.
 * Layer: Data. Browser-side HTML rendering; no React.
 * Dependencies: qrcode (loaded on demand), src/domain/inventoryPrinting.ts,
 *   src/domain/hiddenCharacters.ts.
 *
 * A tag is not a certification, so its signature line is left blank; its
 * removal date is a records date, so it names the records time zone (R12).
 */
import type {
  PrintableItem,
  InventoryPrintKind,
  TagFields,
} from "../domain/inventoryPrinting";
import { withoutHiddenCharacters } from "../domain/hiddenCharacters";

const TAG_MIN_INCHES = 3.5;
const LABEL_MIN_INCHES = 1;
const MAX_INCHES = 6;
const QR_INCHES = 0.95;
// The sheet's top and bottom padding (.06in each), which a label's QR must
// fit inside.
const SHEET_PADDING_INCHES = 0.12;
const SHEET_WIDTH_INCHES = 2;
const POINTS_PER_INCH = 72;
// The smallest text still legible on a hang tag. Tag text shrinks to it and
// wraps; it is never cut.
const TEXT_FLOOR_PT = 6;
// The tag's company prints in a box whose height is reserved, so a 60
// character organization name never pushes the tag onto a second label. It
// shrinks in half points from 8 pt to the floor. The box holds two lines at
// 8 pt or three at the floor, and grows only for longer text typed into Tag
// details.
const COMPANY_MAX_PT = 8;
const COMPANY_STEP_PT = 0.5;
const COMPANY_LINE_HEIGHT = 1.1;
const COMPANY_LINES_AT_FLOOR = 3;
const COMPANY_BOX_PT = Number(
  (COMPANY_LINES_AT_FLOOR * TEXT_FLOOR_PT * COMPANY_LINE_HEIGHT).toFixed(1),
);
// A tag's field rows, roomiest first. The preview prints the first that fits
// the length, so a long reason first gives up the roomy .15 in (10.8 pt)
// rows, then the text shrinks to the floor, and a 3.5 in tag fits one label.
const TAG_DENSITIES: readonly TagDensity[] = [
  { textPt: 7, rowMinPt: 10.8, rowPaddingPt: 1.125 },
  { textPt: 7, rowMinPt: 0, rowPaddingPt: 0.75 },
  { textPt: 6.5, rowMinPt: 0, rowPaddingPt: 0.75 },
  { textPt: TEXT_FLOOR_PT, rowMinPt: 0, rowPaddingPt: 0.75 },
];
const FIELD_LABEL_PT = 6.5;
const COMPANY_WIDTH_PT =
  (SHEET_WIDTH_INCHES - SHEET_PADDING_INCHES) * POINTS_PER_INCH;
// A wrapped line rarely fills its width, so the estimate keeps this share.
const COMPANY_WRAP_SHARE = 0.9;
// Arial Bold advance widths in ems, each the widest of its class rounded up,
// so the estimate never runs short.
const SPACE_EM = 0.28;
const WIDE_EM = 0.95;
const CAPITAL_EM = 0.78;
const NARROW_EM = 0.62;
const FULL_WIDTH_EM = 1;
// Characters from here on (CJK and beyond) print about one em wide.
const FULL_WIDTH_FROM = 0x2e80;

/**
 * Escapes text for use in HTML content and attribute values.
 *
 * @param text - Untrusted text.
 * @returns The text with `& < > " '` replaced by entities.
 */
export const htmlEscape = (text: string) =>
  text.replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );

interface TagDensity {
  textPt: number;
  rowMinPt: number;
  rowPaddingPt: number;
}

/** How many tag densities there are; `density` runs from 0 to one less. */
export const TAG_DENSITY_COUNT = TAG_DENSITIES.length;

/** What to print: the item, label or tag, its length and QR target. */
export interface InventoryPrintDocument {
  item: PrintableItem;
  kind: InventoryPrintKind;
  /** Length in inches: 1–6 for a label, 3.5–6 for a tag. */
  height: number;
  /** The QR code's target; without it a placeholder asks for the address. */
  url?: string;
  /** The tag's fields; required for a tag. */
  tag?: TagFields;
  /**
   * The records time zone line a tag prints beside its QR code
   * (`tagZoneNote`), in 6 pt and wrapped whole; a label ignores it.
   */
  zoneNote: string;
  /**
   * A tag's row density, 0 (roomy 7 pt rows, the default) to
   * `TAG_DENSITY_COUNT - 1` (the most compact); a label ignores it.
   */
  density?: number;
}

/**
 * Renders a complete HTML page for one label or tag, with an @page size of
 * 2in by `height`. A label shows the part number (and serial for a
 * component) beside the QR code; a tag lists the removal fields and ends
 * with the zone line, at the given density. All text is escaped, and record
 * text drops hidden characters.
 *
 * @param document - What to print.
 * @returns The HTML document.
 * @throws {Error} "Choose a tag length between 3.5 and 6 inches." or "Choose
 *   a label length between 1 and 6 inches." for a length out of range;
 *   "Tags are available only for tracked components." for a tag on stock or
 *   without tag fields.
 * @throws {RangeError} "A tag prints its records time zone line (R84)." for
 *   a tag whose `zoneNote` is blank; "Choose a tag density from 0 to 3." for
 *   a density out of range.
 */
export async function inventoryPrintDocument({
  item,
  kind,
  height,
  url,
  tag,
  zoneNote,
  density = 0,
}: InventoryPrintDocument) {
  assertPrintable(item, kind, height, tag);
  if (kind === "tag" && !zoneNote.trim())
    throw new RangeError("A tag prints its records time zone line (R84).");
  const tagRows = TAG_DENSITIES[density];
  if (!tagRows)
    throw new RangeError(
      `Choose a tag density from 0 to ${TAG_DENSITY_COUNT - 1}.`,
    );
  const qr = url
    ? await renderQrSvg(url)
    : '<div class="qr-placeholder">Set QR website address</div>';
  const e = printed;
  const body =
    kind === "tag" && tag
      ? tagHtml(item, tag, qr, zoneNote)
      : `${identityHtml(item)}<div class="qr">${qr}</div>`;
  return `<!doctype html><html><head><meta charset="utf-8"><title>${e(kind === "tag" ? "Component tag" : "Inventory label")} — ${e(item.partNumber)}</title><style>
  ${printStyles(height, tagRows)}
  </style></head><body><main class="sheet ${kind}">${body}</main></body></html>`;
}

/**
 * The font size a removal tag prints its company in: the largest, from 8 pt
 * down to 6 pt in half points, at which the text's estimated width fits the
 * lines the company's box holds at that size.
 *
 * @param company - The company as it will print.
 * @returns The size in points; 6 when even the floor would not fit, in which
 *   case the box grows rather than cut the text.
 */
export function tagCompanyFontPt(company: string): number {
  const ems = estimatedEms(company);
  for (let pt = COMPANY_MAX_PT; pt > TEXT_FLOOR_PT; pt -= COMPANY_STEP_PT) {
    const lines = Math.floor(COMPANY_BOX_PT / (pt * COMPANY_LINE_HEIGHT));
    if (ems * pt <= lines * COMPANY_WIDTH_PT * COMPANY_WRAP_SHARE) return pt;
  }
  return TEXT_FLOOR_PT;
}

function estimatedEms(text: string): number {
  let ems = 0;
  for (const char of text) ems += charEms(char);
  return ems;
}

function charEms(char: string): number {
  if (char.codePointAt(0)! >= FULL_WIDTH_FROM) return FULL_WIDTH_EM;
  if (char === " ") return SPACE_EM;
  if (/[MWmw@]/.test(char)) return WIDE_EM;
  return /\p{Lu}/u.test(char) ? CAPITAL_EM : NARROW_EM;
}

function assertPrintable(
  item: PrintableItem,
  kind: InventoryPrintKind,
  height: number,
  tag?: TagFields,
): void {
  const min = kind === "tag" ? TAG_MIN_INCHES : LABEL_MIN_INCHES;
  if (!Number.isFinite(height) || height < min || height > MAX_INCHES)
    throw new Error(
      kind === "tag"
        ? "Choose a tag length between 3.5 and 6 inches."
        : "Choose a label length between 1 and 6 inches.",
    );
  if (kind === "tag" && (item.kind !== "component" || !tag))
    throw new Error("Tags are available only for tracked components.");
}

// Loaded on demand so the QR encoder stays out of the startup bundle.
async function renderQrSvg(url: string): Promise<string> {
  const { default: qrcode } = await import("qrcode");
  return qrcode.toString(url, {
    type: "svg",
    margin: 4,
    errorCorrectionLevel: "M",
  });
}

function identityHtml(item: PrintableItem): string {
  const e = printed;
  const serial =
    item.kind === "component"
      ? `<small>SERIAL NO.</small><strong>${e(item.serial || "Not recorded")}</strong>`
      : "";
  return `<div class="identity"><small>PART NO.</small><strong>${e(item.partNumber || "Not recorded")}</strong>${serial}</div>`;
}

// A direction override in a part or serial number would print its digits
// reversed on the physical tag, so record text drops hidden characters.
function printed(text: string): string {
  return htmlEscape(withoutHiddenCharacters(text));
}

function fieldHtml(label: string, text: string): string {
  return `<div class="field"><b>${label}:</b> <span>${printed(text) || "&nbsp;"}</span></div>`;
}

function tagHtml(
  item: PrintableItem,
  tag: TagFields,
  qr: string,
  zoneNote: string,
): string {
  const e = printed;
  const fields: [string, string][] = [
    ["Part No.", item.partNumber],
    ["Description", tag.description],
    ["Manufacturer", tag.manufacturer],
    ["Serial No.", item.kind === "component" ? item.serial : ""],
    ["Reference / PO", tag.reference],
    ["Last operator", tag.lastOperator],
    ["NHA", tag.nha],
    ["NHA serial", tag.nhaSerial],
    ["Position", tag.position],
    ["Removal date", tag.removalDate],
    ["Reason", tag.reason],
    ["Condition", tag.condition],
    ["Removed by", tag.removedBy],
    ["Mechanic / A&P", tag.mechanic],
    ["Signature", ""],
  ];
  const rows = fields.map(([label, text]) => fieldHtml(label, text)).join("");
  const company = tag.company || "AIRCRAFT COMPONENT";
  return `<header><strong style="font-size:${tagCompanyFontPt(withoutHiddenCharacters(company))}pt">${e(company)}</strong><h1>PARTS REMOVAL<br>IDENTIFICATION TAG</h1></header>${rows}<footer><div class="qr">${qr}</div><div><b>Tag No.</b><div>${e(tag.tagNumber) || "____________"}</div><small>Scan for inventory record</small><small class="zone-note">${e(zoneNote)}</small></div></footer>`;
}

function printStyles(height: number, tagRows: TagDensity): string {
  const labelQr = Math.min(QR_INCHES, height - SHEET_PADDING_INCHES);
  const { textPt, rowMinPt, rowPaddingPt } = tagRows;
  const labelPt = Math.min(FIELD_LABEL_PT, textPt);
  return `@page {size:2in ${height}in;margin:0} *{box-sizing:border-box} html,body{margin:0;padding:0;background:white;color:black;font-family:Arial,sans-serif} .sheet{width:2in;height:${height}in;padding:.06in;break-after:avoid;overflow:visible} .label{display:flex;align-items:center;gap:.04in}.identity{flex:1;min-width:0;overflow-wrap:anywhere}.identity small{display:block;font-size:6.5pt;margin-top:4px}.identity strong{display:block;font-size:10pt;line-height:1.12}.qr{width:.95in;height:.95in;flex:0 0 .95in}.label .qr{width:${labelQr}in;height:${labelQr}in;flex-basis:${labelQr}in}.qr svg{display:block;width:100%;height:100%;shape-rendering:crispEdges}.qr-placeholder{border:1px dashed #555;height:100%;display:flex;align-items:center;text-align:center;font-size:9px;padding:8px}.tag{font-size:${textPt}pt;line-height:1.12}.tag header{text-align:center;margin-bottom:.02in}.tag header strong{display:block;min-height:${COMPANY_BOX_PT}pt;line-height:${COMPANY_LINE_HEIGHT};overflow-wrap:anywhere}.tag h1{font-size:8pt;margin:.015in 0}.field{display:flex;gap:3px;align-items:baseline;min-height:${rowMinPt}pt;border-bottom:.5px solid black;padding:${rowPaddingPt}pt 0;overflow-wrap:anywhere}.field b{flex-shrink:0;font-size:${labelPt}pt}.field span{min-width:0;flex:1}.tag footer{display:flex;align-items:center;gap:.025in;margin-top:.02in}.tag footer>div:last-child{min-width:0;overflow-wrap:anywhere;flex:1}.tag footer small{display:block;font-size:6.5pt;margin-top:5px}.tag footer .zone-note{font-size:6pt;line-height:1.1;margin-top:3px}`;
}
