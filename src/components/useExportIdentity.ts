/**
 * Responsibility: Says who the browser's exports name, and renders again
 *   when the organization or the install's name changes.
 * Layer: UI. A React hook over the workspace store and the live branding.
 * Dependencies: src/data/store.ts, ./installBranding,
 *   src/domain/organization.ts.
 */
import { useWorkspace } from "../data/store";
import {
  exportIdentity,
  organizationOf,
  type ExportIdentity,
} from "../domain/organization";
import { useInstallAppName } from "./installBranding";

// The live branding follows the snapshot's profile one render late, so for a
// moment the install's name can still be the organization's while the
// snapshot no longer carries it. The organization last read here completes
// that name with its certificate number, so an export never names it without.
let lastOrganization: ExportIdentity | undefined;

/**
 * Who an export made on this device names.
 *
 * @returns The organization on the device's profile, with its certificate
 *   number when saved; else the install's name, as before sign-in or before
 *   the profile arrives, with the certificate number of the organization of
 *   that name last read on this page.
 */
export function useExportIdentity(): ExportIdentity {
  const snapshot = useWorkspace((w) => w.snapshot);
  const installName = useInstallAppName();
  const holder = snapshot ?? {};
  const identity = exportIdentity(holder, installName);
  if (organizationOf(holder)) lastOrganization = identity;
  else if (lastOrganization?.name === installName) return lastOrganization;
  return identity;
}
