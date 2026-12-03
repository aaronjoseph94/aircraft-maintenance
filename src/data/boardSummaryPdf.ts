/**
 * Responsibility: Writes the board summary as a one-document PDF: the
 *   organization's name, fleet status, each aircraft's line, the next 30
 *   days' due items, spend against budget and the backup line, with the
 *   records time zone notes at the foot of every page.
 * Layer: Data. Browser-side jsPDF rendering through pdfLayout; no React.
 * Dependencies: ./pdfLayout, ./pdfFont, src/domain (boardSummary,
 *   aircraftStatus, costs, organization, recordsSettings).
 */
import type { jsPDF } from "jspdf";
import { paragraphPdf, type Paragraph } from "./pdfLayout";
import { loadDejaVuFont } from "./pdfFont";
import type { BoardSummary, BoardAircraftLine } from "../domain/boardSummary";
import { aircraftStatusLabels } from "../domain/aircraftStatus";
import { formatCents } from "../domain/costs";
import type { ExportIdentity } from "../domain/organization";
import {
  PAGE_FOOTER_CHANGES,
  pageFooterNoteLines,
} from "../domain/recordsSettings";

/**
 * Lays the board summary out as paragraphs, then as a PDF whose every page
 * ends with the records time zone's compact footer (R80): its newest 3
 * changes, each cut to one line, and where the full list is.
 *
 * @param summary - The summary to print.
 * @param identity - Who the summary is for; see {@link boardSummaryParagraphs}.
 * @returns The document, ready for `save()`, in DejaVu Sans.
 * @throws {Error} "Unable to load the PDF font. Reconnect and try again." when
 *   the font cannot be fetched, offline included.
 */
export async function boardSummaryPdf(
  summary: BoardSummary,
  identity: ExportIdentity,
): Promise<jsPDF> {
  return paragraphPdf(
    boardSummaryParagraphs(summary, identity),
    await loadDejaVuFont(),
    {
      footer: (fit) =>
        pageFooterNoteLines(summary.records, PAGE_FOOTER_CHANGES, fit),
    },
  );
}

/**
 * The board summary as paragraphs, in reading order: the organization's
 * name, title, the Prepared line (the records date, its zone, and that the
 * document reports recorded status only), fleet status, one line per
 * aircraft, the due list, then the backup line.
 *
 * @param summary - The summary to print.
 * @param identity - Who the summary is for. Only the name prints: the
 *   certificate number belongs on the records package and status sheet.
 * @returns Bold headings and plain lines, in plain punctuation; the first is
 *   the name, in bold.
 */
export function boardSummaryParagraphs(
  summary: BoardSummary,
  identity: ExportIdentity,
): Paragraph[] {
  const { fleet } = summary;
  return [
    { text: identity.name, bold: true },
    {
      text: `Board summary - ${summary.programName || "Flight Program"}`,
      bold: true,
    },
    {
      text: `${summary.prepared}. Recorded status only; not a maintenance release.`,
    },
    { text: "Fleet status", bold: true },
    {
      text:
        `Airworthy ${fleet.airworthy} - Due soon ${fleet["due-soon"]} - ` +
        (fleet["setup-incomplete"]
          ? `Setup incomplete ${fleet["setup-incomplete"]} - `
          : "") +
        `Grounded ${fleet.grounded} - Overdue items ${summary.overdue}`,
    },
    { text: "Aircraft", bold: true },
    ...summary.aircraft.map((line) => ({ text: describeAircraft(line) })),
    { text: "Due in the next 30 days", bold: true },
    ...(summary.upcoming.length
      ? summary.upcoming.map((i) => ({
          text: `${i.registration} - ${i.kind} - ${i.label} - ${i.remaining}`,
        }))
      : [{ text: "Nothing falls due in the next 30 days." }]),
    { text: "Off-site backup", bold: true },
    {
      text:
        summary.backup?.message ??
        "Backup status is not available in this view.",
    },
  ];
}

function describeAircraft(line: BoardAircraftLine): string {
  const { aircraft: a, costs } = line;
  const spend = costs
    ? `${costs.quarterLabel} spend ${formatCents(costs.quarterCents)}; ${costs.year} ${formatCents(costs.yearCents)}` +
      (costs.budgetCents === undefined
        ? ", no budget set"
        : ` of ${formatCents(costs.budgetCents)} budget${costs.overBudget ? " (over budget)" : ""}`)
    : "Spend not available";
  return (
    `${a.registration} (${a.make} ${a.model}): ${aircraftStatusLabels[line.status]}. ` +
    `${line.overdue} overdue, ${line.dueSoon} due soon. ` +
    `${line.openDiscrepancies} open ${line.openDiscrepancies === 1 ? "discrepancy" : "discrepancies"}` +
    (line.grounding ? ` (${line.grounding} grounding)` : "") +
    `. ${spend}.`
  );
}
