/**
 * Responsibility: Prints one aircraft's status sheet as a landscape PDF.
 * Layer: Data. Browser-side jsPDF rendering; no React.
 * Dependencies: src/data/tablePdf.ts (layout), src/data/pdfFont.ts (the
 *   embedded font), src/domain/statusSheet.ts (content), src/domain/flights.ts
 *   (formatUtcMinute), src/domain/model.ts (localDate),
 *   src/domain/organization.ts (the organization line).
 *
 * A summary of recorded status for the 14 CFR 91.417(a)(2) records, not a
 * maintenance release: the footer of every page says so.
 */
import type { jsPDF } from "jspdf";
import { formatUtcMinute } from "../domain/flights";
import { localDate, type Snapshot } from "../domain/model";
import { organizationLine, type ExportIdentity } from "../domain/organization";
import { statusSheet, type StatusSectionId } from "../domain/statusSheet";
import { loadDejaVuFont } from "./pdfFont";
import { tablePdf } from "./tablePdf";

/** Relative column widths of each status sheet table. */
export const STATUS_COLUMN_SHARES: Record<StatusSectionId, number[]> = {
  overview: [34, 32, 42, 32, 38, 60],
  components: [45, 65, 39, 28, 28, 28, 26],
  limits: [58, 75, 44, 40, 42],
  inspections: [46, 27, 29, 25, 24, 23, 22, 22, 28],
  airworthiness: [31, 45, 80, 63, 40],
  form337: [170, 50, 39],
  discrepancies: [30, 123, 58, 48],
};

/** Printed in the footer of every page. */
const STATUS_SHEET_FOOTER =
  "Recorded status only. Consult aircraft records for actual sign-offs; not a maintenance release.";

/**
 * Builds the status sheet for one aircraft, as recorded in the snapshot, in
 * the embedded DejaVu Sans, so a customer's names print as written; a
 * character the font lacks prints as a box (see {@link tablePdf}).
 *
 * @param state - Snapshot holding the aircraft and its records.
 * @param aircraftUuid - The aircraft to report on.
 * @param identity - Who the sheet names at the band's right, with the
 *   certificate number when the organization holds one.
 * @param now - When the sheet is generated; it sets "today" for due dates.
 * @returns The document, ready for `save()`.
 * @throws {Rejection} "Aircraft not found." when the snapshot lacks the
 *   aircraft.
 * @throws {Error} "Unable to load the PDF font. Reconnect and try again."
 *   when the font request fails; offline, before the font was ever fetched,
 *   fetch's own error.
 */
export async function aircraftStatusReport(
  state: Snapshot,
  aircraftUuid: string,
  identity: ExportIdentity,
  now = new Date(),
): Promise<jsPDF> {
  const { header, sections } = statusSheet(
    state,
    aircraftUuid,
    localDate(now.getTime()),
  );
  const font = await loadDejaVuFont();
  return tablePdf(
    sections.map((section) => ({
      ...section,
      shares: STATUS_COLUMN_SHARES[section.id],
    })),
    {
      orientation: "landscape",
      header: {
        title: `${header.registration} | AIRCRAFT STATUS SHEET`,
        subtitle: `${header.makeModel} | S/N ${header.serial}`,
        right: `Generated ${formatUtcMinute(now.toISOString())} UTC`,
        organization: organizationLine(identity),
      },
      footer: { note: STATUS_SHEET_FOOTER, label: header.registration },
      font,
    },
  );
}
