/**
 * Responsibility: The "Export status sheet" button that saves an aircraft's
 *   status sheet as a PDF.
 * Layer: UI. Reads the snapshot it is given; the PDF is built in src/data.
 * Dependencies: src/domain/model.ts (Snapshot type),
 *   src/domain/hiddenCharacters.ts (fileNamePart),
 *   src/domain/recordsSettings.ts (recordsTodayOf),
 *   src/domain/organization.ts (ExportIdentity type),
 *   src/data/aircraftStatusReport.ts (loaded on first export), ./ui.tsx,
 *   ./useExportIdentity.
 *
 * The report module pulls in jsPDF, so it loads only when someone exports.
 */
import { useState } from "react";
import { fileNamePart } from "../domain/hiddenCharacters";
import type { Snapshot } from "../domain/model";
import type { ExportIdentity } from "../domain/organization";
import { recordsTodayOf } from "../domain/recordsSettings";
import { errorText } from "./ui";
import { useExportIdentity } from "./useExportIdentity";

/**
 * Button that builds the aircraft's status sheet, naming the organization,
 * and saves it as `<registration>-status-<date>.pdf`, dated by the records
 * date the sheet judges statuses on.
 *
 * @param props.state - Snapshot holding the aircraft and its records.
 * @param props.aircraftUuid - The aircraft to report on.
 * @returns The button, with an alert under it when the export fails.
 */
export function ExportAircraftStatus({
  state,
  aircraftUuid,
}: {
  state: Snapshot;
  aircraftUuid: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const identity = useExportIdentity();
  async function exportSheet() {
    setBusy(true);
    setError("");
    try {
      await saveStatusSheet(state, aircraftUuid, identity);
    } catch (e) {
      setError(errorText(e, "Unable to export status sheet."));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div>
      <button className="button" disabled={busy} onClick={exportSheet}>
        {busy ? "Generating PDF…" : "Export status sheet"}
      </button>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

async function saveStatusSheet(
  state: Snapshot,
  aircraftUuid: string,
  identity: ExportIdentity,
) {
  const { aircraftStatusReport } = await import("../data/aircraftStatusReport");
  const registration =
    state.aircraft.find((a) => a.uuid === aircraftUuid)?.registration ?? "";
  const now = new Date();
  const date = recordsTodayOf(state, now.getTime());
  (await aircraftStatusReport(state, aircraftUuid, identity, now)).save(
    `${fileNamePart(registration, "aircraft")}-status-${date}.pdf`,
  );
}
