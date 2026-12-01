/**
 * Responsibility: Shows a change-log entry's recorded values before and
 *   after the change.
 * Layer: UI. Presentational; no rules.
 * Dependencies: src/domain/model.ts (AuditEntry type).
 */
import type { AuditEntry } from "../domain/model";

/**
 * A change-log entry's values before and after the change, pretty-printed
 * behind a "View recorded values" disclosure.
 *
 * @param props.entry - The entry; `before` and `after` are JSON text.
 * @returns "No previous value" or "No new value" for a side not recorded.
 * @throws {SyntaxError} When a recorded value is not JSON.
 */
export function AuditValues({ entry }: { entry: AuditEntry }) {
  return (
    <details>
      <summary>View recorded values</summary>
      <div className="rec-audit-values">
        <AuditValue
          heading="Before"
          json={entry.before}
          empty="No previous value"
        />
        <AuditValue heading="After" json={entry.after} empty="No new value" />
      </div>
    </details>
  );
}

function AuditValue({
  heading,
  json,
  empty,
}: {
  heading: string;
  json?: string;
  empty: string;
}) {
  return (
    <div>
      <h4>{heading}</h4>
      <pre>{json ? JSON.stringify(JSON.parse(json), null, 2) : empty}</pre>
    </div>
  );
}
