/**
 * Responsibility: The About these records page: how this install keeps its
 *   maintenance records, in plain words, for every signed-in view.
 * Layer: UI. React screen; reads only the install profile from the workspace.
 * Dependencies: src/data/store, src/domain/organization, ./design,
 *   ./RecordsTimeZoneSettings.
 *
 * Owners and board members reach it too, so a section added here may show
 * only what the install profile gives every role, never a program's records.
 */
import { Fragment } from "react";
import { useWorkspace } from "../data/store";
import {
  organizationAddressLines,
  organizationLine,
  organizationOf,
} from "../domain/organization";
import { PageHeader } from "./design";
import { RecordsTimeZoneSection } from "./RecordsTimeZoneSettings";

/**
 * The About these records page, open to every view, owner and board
 * included.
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
      <OrganizationSection />
      <RecordsTimeZoneSection />
    </div>
  );
}

// The identity has no contact person, so nothing here can print one; the
// section waits until an administrator has saved the organization.
function OrganizationSection() {
  const s = useWorkspace((x) => x.snapshot);
  const organization = s ? organizationOf(s) : null;
  if (!organization) return null;
  const lines = organizationAddressLines(organization);
  return (
    <section aria-labelledby="about-organization">
      <h2 id="about-organization">Organization</h2>
      <p>{organizationLine(organization)}</p>
      {lines.length > 0 && (
        <p>
          {lines.map((line, n) => (
            <Fragment key={n}>
              {n > 0 && <br />}
              {line}
            </Fragment>
          ))}
        </p>
      )}
    </section>
  );
}
