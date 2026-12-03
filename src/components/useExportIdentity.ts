/**
 * Responsibility: Says who the browser's exports name, and renders again
 *   when the organization or the install's name changes.
 * Layer: UI. A React hook over the workspace store and the live branding.
 * Dependencies: src/data/store.ts, ./installBranding,
 *   src/domain/organization.ts.
 */
import { useWorkspace } from "../data/store";
import { exportIdentity, type ExportIdentity } from "../domain/organization";
import { useInstallAppName } from "./installBranding";

/**
 * Who an export made on this device names.
 *
 * @returns The organization on the device's profile, with its certificate
 *   number when saved; else the install config's name, as before sign-in or
 *   before the profile arrives.
 */
export function useExportIdentity(): ExportIdentity {
  const snapshot = useWorkspace((w) => w.snapshot);
  return exportIdentity(snapshot ?? {}, useInstallAppName());
}
