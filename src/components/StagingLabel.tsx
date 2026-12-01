/**
 * Responsibility: The staging label, so nobody takes the vendor's staging
 *   install, which holds test data, for a real install's FAA records.
 * Layer: UI. React component; the demo banner's style (src/styles.css).
 * Dependencies: src/domain/installConfig.ts (InstallEnvironment).
 */
import type { InstallEnvironment } from "../domain/installConfig";

/**
 * Says the install is staging, at the top of a welcome card or a workspace
 * screen. A note, not a live region: screen readers read it in place and
 * never announce it.
 *
 * @param props.environment - The install's environment; undefined while no
 *   config is known.
 * @returns The label on a staging install; nothing otherwise.
 */
export function StagingLabel({
  environment,
}: {
  environment: InstallEnvironment | undefined;
}) {
  if (environment !== "staging") return null;
  return (
    <p className="demo-banner" role="note">
      Staging · test data only
    </p>
  );
}
