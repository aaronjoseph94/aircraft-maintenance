/**
 * Responsibility: The About these records page: how this install keeps its
 *   maintenance records, in plain words, for every signed-in view.
 * Layer: UI. React screen; reads only what every active session already has.
 * Dependencies: ./design.
 *
 * Owners and board members reach it too, so a section added here may show
 * only what the install profile gives every role, never a program's records.
 */
import { PageHeader } from "./design";

/**
 * The About these records page, open to every view, owner and board
 * included, and offline from the cached workspace.
 *
 * @returns The page's heading and lead line, then its sections.
 */
export function AboutRecords() {
  return (
    <div className="about-records">
      <PageHeader
        eyebrow="HELP"
        title="About these records"
        description="How this install keeps its maintenance records, for everyone who reads them."
      />
    </div>
  );
}
