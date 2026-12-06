/**
 * Responsibility: Settings → Organization: the install-wide blocks every
 *   Flight Program shares, in cards, in the order of ORGANIZATION_ANCHORS;
 *   today the Getting started, Details, Look, Flight types, Records time
 *   zone and Privacy and terms blocks.
 * Layer: UI. React components; system administrators only (Settings checks,
 *   and the server refuses everyone else).
 * Dependencies: react, @phosphor-icons/react, src/data/store, src/domain
 *   (flightTypes, settingsAnchors), ./GettingStarted, ./OrganizationDetails,
 *   ./OrganizationLook, ./PrivacyAndTermsSettings, ./RecordsTimeZoneSettings,
 *   ./SettingsBlock, ./ui.
 */
import {
  useEffect,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
  type SyntheticEvent,
} from "react";
import { ArrowDown, ArrowUp, WifiSlash } from "@phosphor-icons/react";
import { useWorkspace } from "../data/store";
import {
  FLIGHT_TYPE_LABEL_MAX,
  flightTypesOf,
  type FlightType,
  type FlightTypeCommand,
  type FlightTypeList,
} from "../domain/flightTypes";
import type { OrganizationAnchor } from "../domain/settingsAnchors";
import { GettingStartedSettings } from "./GettingStarted";
import { OrganizationDetails } from "./OrganizationDetails";
import { OrganizationLook } from "./OrganizationLook";
import { PrivacyAndTermsSettings } from "./PrivacyAndTermsSettings";
import { RecordsTimeZoneBlock } from "./RecordsTimeZoneSettings";
import { Block, Group } from "./SettingsBlock";
import {
  AsyncForm,
  Field,
  Modal,
  errorText,
  useRevealError,
  value,
} from "./ui";

// Each block at its anchor; the section renders them in anchor order, so a
// new block takes its place by adding one line here.
const BLOCKS: Partial<Record<OrganizationAnchor, ComponentType>> = {
  "getting-started": GettingStartedSettings,
  "organization-details": OrganizationDetails,
  "organization-look": OrganizationLook,
  "organization-flight-types": FlightTypesBlock,
  "records-time-zone": RecordsTimeZoneBlock,
  "privacy-and-terms": PrivacyAndTermsSettings,
};

/**
 * The Organization section's cards, by meaning: the setup checklist; who the
 * organization is and how it looks; the lists flights draw on; the rules its
 * records follow. Read in order they are exactly {@link ORGANIZATION_ANCHORS}.
 */
export const ORGANIZATION_CARDS: readonly (readonly OrganizationAnchor[])[] = [
  ["getting-started"],
  ["organization-details", "organization-look"],
  ["organization-flight-types"],
  ["records-time-zone", "privacy-and-terms"],
];

/**
 * The Organization section's blocks in cards, in the order of
 * {@link ORGANIZATION_ANCHORS}, each with its anchor as its id.
 *
 * @returns One card per entry of {@link ORGANIZATION_CARDS}, holding the
 *   blocks this release has; none for an anchor without one.
 */
export function OrganizationBlocks() {
  return ORGANIZATION_CARDS.map((anchors) => (
    <Group key={anchors[0]}>
      {anchors.map((anchor) => {
        const OrganizationBlock = BLOCKS[anchor];
        return OrganizationBlock && <OrganizationBlock key={anchor} />;
      })}
    </Group>
  ));
}

type Send = (
  command: FlightTypeCommand,
  done: string,
  focusId?: string,
) => Promise<void>;
type Click = (
  event: SyntheticEvent<HTMLElement>,
  command: FlightTypeCommand & { id: string },
  done: string,
) => void;

// Online only: a list change is a stored setting, never queued, so the
// controls stay read-only until the device reconnects.
function FlightTypesBlock() {
  const s = useWorkspace((x) => x.snapshot)!;
  const { backend, online, connected } = useWorkspace();
  const list = flightTypesOf(s);
  const change = useFlightTypeChange(
    s.installProfile?.versions?.flightType ?? 0,
    (input) => backend!.flightTypes(input),
  );
  const [retiring, setRetiring] = useState<FlightType>();
  const live = online && connected;
  return (
    <Block
      id="organization-flight-types"
      title="Flight types"
      description="Flights keep the type they were logged with. To fix a spelling, add the corrected type and retire the old one."
    >
      <TypeRows
        list={list}
        locked={!live || change.busy}
        click={change.click}
        onRetire={setRetiring}
      />
      <AddFlightType disabled={!live} send={change.send} />
      <ChangeMessages live={live} change={change} />
      {retiring && (
        <RetireDialog
          type={retiring}
          send={change.send}
          onClose={() => setRetiring(undefined)}
        />
      )}
    </Block>
  );
}

// The offline line, then the live region that announces each result, and a
// refused button's alert.
function ChangeMessages({
  live,
  change,
}: {
  live: boolean;
  change: ReturnType<typeof useFlightTypeChange>;
}) {
  return (
    <>
      {!live && (
        <p className="set-hint set-offline">
          <WifiSlash size={16} aria-hidden="true" /> Reconnect to change.
        </p>
      )}
      <p role="status" className="set-hint set-live">
        {change.status}
      </p>
      {change.error && (
        <p ref={change.alertRef} role="alert" className="error">
          {change.error}
        </p>
      )}
    </>
  );
}

// Each button's accessible name is its visible words, then its type's label
// ("Retire: Banner tow"): a speech user saying the words matches it (WCAG
// 2.5.3), and a screen reader's button list tells the rows apart.
function TypeRows({
  list,
  locked,
  click,
  onRetire,
}: {
  list: FlightTypeList;
  locked: boolean;
  click: Click;
  onRetire: (type: FlightType) => void;
}) {
  const active = list.types.filter((t) => !t.retired);
  const retired = list.types.filter((t) => t.retired);
  return (
    <>
      <h4 className="set-types-heading">In use</h4>
      <ol className="set-types">
        {active.map((type, n) => (
          <ActiveRow
            key={type.id}
            type={type}
            isDefault={type.id === list.defaultId}
            up={neighbourIndex(list, active[n - 1])}
            down={neighbourIndex(list, active[n + 1])}
            locked={locked}
            click={click}
            onRetire={onRetire}
          />
        ))}
      </ol>
      {retired.length > 0 && (
        <RetiredRows retired={retired} locked={locked} click={click} />
      )}
    </>
  );
}

// The default has neither Make default nor Retire: retiring it is refused
// until another type is the default.
function ActiveRow({
  type,
  isDefault,
  up,
  down,
  locked,
  click,
  onRetire,
}: {
  type: FlightType;
  isDefault: boolean;
  up: number | undefined;
  down: number | undefined;
  locked: boolean;
  click: Click;
  onRetire: (type: FlightType) => void;
}) {
  const move = { type, locked, click };
  return (
    <li>
      <TypeLabel type={type} isDefault={isDefault} />
      <span className="set-type-actions">
        {!isDefault && (
          <RowButton
            name={`Make default: ${type.label}`}
            disabled={locked}
            onClick={(e) =>
              click(
                e,
                { action: "makeDefault", id: type.id },
                `“${type.label}” is now the default.`,
              )
            }
          >
            Make default
          </RowButton>
        )}
        <MoveButton {...move} to={up} direction="up" />
        <MoveButton {...move} to={down} direction="down" />
        {!isDefault && (
          <RowButton
            name={`Retire: ${type.label}`}
            disabled={locked}
            onClick={() => onRetire(type)}
          >
            Retire…
          </RowButton>
        )}
      </span>
    </li>
  );
}

function RetiredRows({
  retired,
  locked,
  click,
}: {
  retired: FlightType[];
  locked: boolean;
  click: Click;
}) {
  return (
    <>
      <h4 className="set-types-heading">Retired</h4>
      <ul className="set-types">
        {retired.map((type) => (
          <li key={type.id}>
            <TypeLabel type={type} isDefault={false} />
            <RowButton
              name={`Restore: ${type.label}`}
              disabled={locked}
              onClick={(e) =>
                click(
                  e,
                  { action: "restore", id: type.id },
                  `“${type.label}” restored.`,
                )
              }
            >
              Restore
            </RowButton>
          </li>
        ))}
      </ul>
    </>
  );
}

// Focus lands here after a change to the type, wherever its row moved; the
// default is said in words, not by colour alone.
function TypeLabel({
  type,
  isDefault,
}: {
  type: FlightType;
  isDefault: boolean;
}) {
  return (
    <span className="set-type-text">
      <span id={typeAnchor(type.id)} tabIndex={-1} className="set-type-label">
        {type.label}
      </span>
      {isDefault && <span className="set-type-default">Default</span>}
    </span>
  );
}

function MoveButton({
  type,
  to,
  direction,
  locked,
  click,
}: {
  type: FlightType;
  to: number | undefined;
  direction: "up" | "down";
  locked: boolean;
  click: Click;
}) {
  const Icon = direction === "down" ? ArrowDown : ArrowUp;
  return (
    <RowButton
      name={`Move ${direction}: ${type.label}`}
      icon
      disabled={locked || to === undefined}
      onClick={(e) =>
        to !== undefined &&
        click(
          e,
          { action: "move", id: type.id, to },
          `“${type.label}” moved ${direction}.`,
        )
      }
    >
      <Icon size={15} aria-hidden="true" />
    </RowButton>
  );
}

// An icon-only button shows its name as a tooltip too.
function RowButton({
  name,
  icon = false,
  disabled,
  onClick,
  children,
}: {
  name: string;
  icon?: boolean;
  disabled: boolean;
  onClick: (event: SyntheticEvent<HTMLElement>) => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className="button small"
      aria-label={name}
      title={icon ? name : undefined}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

function AddFlightType({ disabled, send }: { disabled: boolean; send: Send }) {
  // A new key clears the form after each type is added, and focus returns to
  // the field for the next one.
  const [added, setAdded] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (added) input.current?.focus();
  }, [added]);
  return (
    <AsyncForm
      key={added}
      submitLabel="Add a flight type"
      disabled={disabled}
      onSubmit={async (data) => {
        const label = value(data, "label");
        await send({ action: "add", label }, `“${label}” added.`);
        setAdded((n) => n + 1);
      }}
    >
      <Field label="New flight type">
        <input
          ref={input}
          name="label"
          required
          maxLength={FLIGHT_TYPE_LABEL_MAX}
          autoComplete="off"
        />
      </Field>
    </AsyncForm>
  );
}

function RetireDialog({
  type,
  send,
  onClose,
}: {
  type: FlightType;
  send: Send;
  onClose: () => void;
}) {
  return (
    <Modal title={`Retire ${type.label}`} onClose={onClose}>
      <p className="set-hint">
        New flights can no longer choose it. Flights already logged, or waiting
        on a device to sync, keep it, and it can be restored later.
      </p>
      <AsyncForm
        submitLabel="Retire type"
        onClose={onClose}
        onSubmit={async (data) => {
          const reason = value(data, "reason") || undefined;
          const command = { action: "retire" as const, id: type.id, reason };
          await send(command, `“${type.label}” retired.`, type.id);
          onClose();
        }}
      >
        <Field label="Reason (optional)" hint="Shown in the change log.">
          <textarea name="reason" rows={3} />
        </Field>
      </AsyncForm>
    </Modal>
  );
}

// A save names the version the list was shown at, so a second click sent
// before the new list arrives is refused as a stale save rather than applied
// to a list the administrator has not seen.
function useFlightTypeChange(
  version: number,
  persist: (input: {
    command: FlightTypeCommand;
    version: number;
  }) => Promise<unknown>,
) {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const focusAfterRef = useFocusAfterChange(version, status);
  const { alertRef, rememberOrigin } = useRevealError(error);
  const send: Send = async (command, done, focusId) => {
    setStatus("");
    setError("");
    await persist({ command, version });
    if (focusId) focusAfterRef.current = { id: focusId, from: version };
    setStatus(done);
  };
  const click: Click = (event, command, done) => {
    rememberOrigin(event);
    void runClick(command, done);
  };
  async function runClick(
    command: FlightTypeCommand & { id: string },
    done: string,
  ) {
    setBusy(true);
    try {
      await send(command, done, command.id);
    } catch (e) {
      // A refusal (a list rule, a stale save, no permission) shows beside
      // the list, and focus returns to the button.
      setError(errorText(e, "Unable to change the flight types."));
    } finally {
      setBusy(false);
    }
  }
  return { busy, status, error, alertRef, send, click };
}

// Focus moves to the changed type once its new list is shown: at once in
// the demo, after the profile arrives on a live install.
function useFocusAfterChange(version: number, status: string) {
  const focusAfterRef = useRef<{ id: string; from: number }>(undefined);
  useEffect(() => {
    const target = focusAfterRef.current;
    if (!target || target.from === version) return;
    focusAfterRef.current = undefined;
    document.getElementById(typeAnchor(target.id))?.focus();
  }, [version, status]);
  return focusAfterRef;
}

// The index in the whole list, retired types included, of the type in use
// that a move swaps places with; none at either end.
function neighbourIndex(
  list: FlightTypeList,
  neighbour: FlightType | undefined,
): number | undefined {
  return neighbour ? list.types.indexOf(neighbour) : undefined;
}

function typeAnchor(id: string) {
  return `flight-type-${id}`;
}
