/**
 * Responsibility: The Settings block that turns urgent alerts on this device
 *   on or off (Web Push), or says why this device cannot have them.
 * Layer: UI. React component over src/data/pushDevice.ts and the Backend.
 * Dependencies: react, @phosphor-icons/react, src/data (store, pushDevice,
 *   backend types), ./design, ./SettingsBlock, ./ui.
 */
import { useEffect, useState } from "react";
import { WifiSlash } from "@phosphor-icons/react";
import type { Backend } from "../data/backend";
import {
  deviceAlertsOn,
  disablePushAlerts,
  enablePushAlerts,
  needsHomeScreenInstall,
  pushSupported,
} from "../data/pushDevice";
import { useWorkspace } from "../data/store";
import { Switch } from "./design";
import { Block } from "./SettingsBlock";
import { errorText } from "./ui";

type PushDevice = ReturnType<typeof usePushDevice>;

/**
 * "Alerts on this device": a switch that subscribes this browser to urgent
 * alerts, or in its place why it cannot: the demo, a browser without push,
 * or a deployment without push keys.
 *
 * @returns The block.
 */
export function DeviceAlertsBlock() {
  const { backend, online, connected, demo } = useWorkspace();
  const live = online && connected;
  const device = usePushDevice(backend, demo);
  const reason = unavailableReason(demo, device);
  return (
    <Block
      title="Alerts on this device"
      description="Urgent alerts, even with the app closed."
      side={
        !reason &&
        device.available && (
          <Switch
            label="Alert this device"
            checked={device.enabled}
            disabled={!live || device.busy}
            onChange={(next) => void device.toggle(next)}
          />
        )
      }
    >
      {reason && <p className="set-empty">{reason}</p>}
      {!live && !reason && (
        <p className="set-hint set-offline">
          <WifiSlash size={16} aria-hidden="true" /> Reconnect to change this.
        </p>
      )}
      {device.error && (
        <p role="alert" className="error">
          {device.error}
        </p>
      )}
    </Block>
  );
}

// Nothing while the deployment's key is still loading.
function unavailableReason(demo: boolean, device: PushDevice) {
  if (demo) return "Not available in the demo: no alerts leave this browser.";
  if (needsHomeScreenInstall())
    return "On iPhone or iPad, add the app to the Home Screen first (iOS 16.4+).";
  if (!pushSupported())
    return "This browser can't receive alerts; use a current one.";
  if (device.failed)
    return "Couldn't check device alerts. Reconnect and reload.";
  if (device.key === "")
    return "Device alerts are off for this deployment; its operator can turn them on.";
  return undefined;
}

// The deployment's key and whether this account holds this device's
// subscription load once per backend; a reply after the block closes is
// dropped. The demo, and a browser without push, never ask.
function usePushDevice(backend: Backend | null, demo: boolean) {
  const supported = !demo && backend !== null && pushSupported();
  const [key, setKey] = useState<string>();
  const [failed, setFailed] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const { busy, error, toggle } = usePushToggle(backend, key, setEnabled);
  useEffect(() => {
    if (!supported) return;
    let active = true;
    void loadDeviceState(backend).then(
      (state) => {
        if (!active) return;
        setKey(state.publicKey);
        setEnabled(state.enabled);
      },
      // Without the key the switch stays hidden; the bell still works.
      () => active && setFailed(true),
    );
    return () => {
      active = false;
    };
  }, [backend, supported]);
  return {
    available: supported && !!key,
    key,
    failed,
    enabled,
    busy,
    error,
    toggle,
  };
}

function usePushToggle(
  backend: Backend | null,
  key: string | undefined,
  setEnabled: (enabled: boolean) => void,
) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function toggle(next: boolean) {
    if (!backend || !key) return;
    setBusy(true);
    setError("");
    try {
      if (next) await enablePushAlerts(backend, key);
      else await disablePushAlerts(backend);
      setEnabled(next);
    } catch (e) {
      setError(errorText(e, "Unable to change alerts on this device."));
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, toggle };
}

async function loadDeviceState(backend: Backend) {
  const publicKey = await backend.pushPublicKey();
  const enabled = !!publicKey && (await deviceAlertsOn(backend, publicKey));
  return { publicKey, enabled };
}
