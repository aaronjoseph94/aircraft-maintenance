/**
 * Responsibility: The read-only blocks of Settings → System: which optional
 *   features are on, where alert email comes from, and the off-site backup
 *   status.
 * Layer: UI. React components; system administrators only (Settings checks).
 * Dependencies: react, src/data (store, deviceManuals), src/domain (alerts,
 *   emailSettings, model, offsiteBackups), ./design, ./SettingsBlock,
 *   ./useDeploymentFeatures.
 */
import { useEffect, useState } from "react";
import { useWorkspace } from "../data/store";
import { formatBytes } from "../data/deviceManuals";
import type { Snapshot } from "../domain/model";
import { wantsAlertEmails } from "../domain/alerts";
import type { EmailSource } from "../domain/emailSettings";
import {
  offsiteFreshness,
  OFFSITE_STALE_AFTER_MS,
  type OffsiteCopy,
} from "../domain/offsiteBackups";
import { StatusPill, type Tone } from "./design";
import { Block, settingsDateTime } from "./SettingsBlock";
import type { DeploymentFeatures } from "./useDeploymentFeatures";

const MS_PER_HOUR = 3_600_000;
const STALE_HOURS = OFFSITE_STALE_AFTER_MS / MS_PER_HOUR;

/**
 * Each optional feature of the deployment, on or not set up, and where each
 * is set. The demo has no alerts and says so, and whether it reports errors.
 *
 * @param props.features - What the deployment offers, as far as known.
 * @param props.emailSource - Where alert email comes from; undefined until
 *   the email settings load.
 * @param props.keyUnreadable - The saved email key cannot be opened.
 */
export function DeploymentStatus({
  features,
  emailSource,
  keyUnreadable = false,
}: {
  features: DeploymentFeatures;
  emailSource?: EmailSource;
  keyUnreadable?: boolean;
}) {
  const demo = useWorkspace((s) => s.demo);
  const rows: [string, { text: string; tone: Tone }][] = [
    ["Alert email (Resend)", alertEmailStatus(emailSource, keyUnreadable)],
    ["Alerts on devices (Web Push)", featureStatus(features.devicePush)],
    [
      "Browser error reporting (Sentry)",
      featureStatus(features.errorReporting),
    ],
  ];
  return (
    <Block
      title="Deployment status"
      description="Alert email is set under Email sending below. Alerts on devices and error reporting are set when your install is deployed; ask your vendor."
    >
      {demo ? (
        <p className="set-empty">{demoStatus(features.errorReporting)}</p>
      ) : (
        <ul className="set-status-list">
          {rows.map(([label, { text, tone }]) => (
            <li key={label}>
              <span>{label}</span>
              <StatusPill tone={tone}>{text}</StatusPill>
            </li>
          ))}
        </ul>
      )}
    </Block>
  );
}

/**
 * Words where alert email comes from, for Deployment status and the Email
 * sending block.
 *
 * @param source - From the email settings; undefined until they load.
 * @param keyUnreadable - The saved key cannot be opened, so email is skipped.
 * @returns "On" for the key saved in the app; a warning to move the
 *   deployment's variables into the app; "Not set up"; "Key cannot be read"
 *   (danger) for an unreadable saved key; "Unknown" before loading.
 */
export function alertEmailStatus(
  source: EmailSource | undefined,
  keyUnreadable = false,
): { text: string; tone: Tone } {
  if (source === "app" && keyUnreadable)
    return { text: "Key cannot be read", tone: "danger" };
  if (source === "app") return { text: "On", tone: "good" };
  if (source === "environment")
    return { text: "On (deployment settings; move them here)", tone: "warn" };
  if (source === "none") return { text: "Not set up", tone: "warn" };
  return { text: "Unknown", tone: "neutral" };
}

/** The newest off-site backup (ADR-0008), which the backup job records
 * through backups:recordOffsiteCopy. */
export function OffsiteBackups() {
  const { snapshot, connected, demo } = useWorkspace();
  const s = snapshot!;
  const { loaded, failed } = useOffsiteCopy();
  const freshness = loaded && offsiteFreshness(loaded.copy, loaded.at);
  return (
    <Block
      id="offsite-backups"
      title="Off-site backups"
      description={`Each backup run uploads a copy of all records and files to Cloudflare R2 (not encrypted unless a backup key is set). For now, whoever runs the deployment starts each run by hand. If the newest copy is more than ${STALE_HOURS} hours old, this panel shows a warning; system administrators who get the daily alert email are also emailed, when email is set up.`}
    >
      {demo ? (
        <p className="set-empty">
          Off-site backups run only on the production deployment.
        </p>
      ) : freshness ? (
        <BackupStatus s={s} copy={loaded.copy} freshness={freshness} />
      ) : (
        <p className="set-hint">{backupWaitText(failed, connected)}</p>
      )}
      <p className="set-hint">
        Restoring a backup is done by whoever runs the deployment, following the
        backup and restore runbook.
      </p>
    </Block>
  );
}

// The newest copy and when it was loaded, so its age is shown as of then.
// The demo has no backups; a reply after the page closes is dropped.
function useOffsiteCopy() {
  const { backend, connected, demo } = useWorkspace();
  const [loaded, setLoaded] = useState<{
    copy: OffsiteCopy | null;
    at: number;
  }>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    if (!demo && backend && connected)
      backend.latestOffsiteCopy().then(
        (copy) => {
          if (!active) return;
          setLoaded({ copy, at: Date.now() });
          setFailed(false);
        },
        () => {
          if (active) setFailed(true);
        },
      );
    return () => {
      active = false;
    };
  }, [backend, connected, demo]);
  return { loaded, failed };
}

function BackupStatus({
  s,
  copy,
  freshness,
}: {
  s: Snapshot;
  copy: OffsiteCopy | null;
  freshness: ReturnType<typeof offsiteFreshness>;
}) {
  return (
    <>
      <div className="set-backup-status">
        <StatusPill tone={freshness.status === "ok" ? "good" : "warn"}>
          {freshness.status === "ok" ? "OK" : "Warning"}
        </StatusPill>
        <p>{freshness.message}</p>
      </div>
      {copy && <BackupFacts copy={copy} />}
      {!wantsAlertEmails(s.user, s.groups, s.activeProgramUuid) && (
        <p className="set-hint">
          Your alert email is off, so backup warnings show only here. Turn on
          “Email me a daily alert digest” under Alerts to get them by email.
        </p>
      )}
    </>
  );
}

function BackupFacts({ copy }: { copy: OffsiteCopy }) {
  return (
    <dl className="set-facts">
      <div>
        <dt>Last copy</dt>
        <dd>{settingsDateTime(copy.completedAt)}</dd>
      </div>
      <div>
        <dt>Size</dt>
        <dd>{formatBytes(copy.bytes)}</dd>
      </div>
      <div>
        <dt>Last monthly copy</dt>
        <dd>
          {copy.monthlyCompletedAt
            ? settingsDateTime(copy.monthlyCompletedAt)
            : "None yet"}
        </dd>
      </div>
    </dl>
  );
}

// Staging and the vendor's demo install carry the vendor's DSN, so a demo
// can report errors too.
function demoStatus(errorReporting: boolean) {
  return errorReporting
    ? "The demo sends no email or device alerts. It reports browser errors, with personal data and record text removed."
    : "The demo sends no email or device alerts and reports no errors.";
}

function featureStatus(on: boolean | undefined): { text: string; tone: Tone } {
  if (on === undefined) return { text: "Unknown", tone: "neutral" };
  return on
    ? { text: "On", tone: "good" }
    : { text: "Not set up", tone: "warn" };
}

function backupWaitText(failed: boolean, connected: boolean) {
  if (failed)
    return "Could not load the off-site backup status. Reconnect and reload.";
  return connected
    ? "Checking off-site backups…"
    : "Reconnect to see the off-site backup status.";
}
