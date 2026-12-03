/**
 * Responsibility: Getting started: the overview card and Settings →
 *   Organization's block, both over the install's live setup facts.
 * Layer: UI. React components; system administrators only (the overview and
 *   Settings check, and the server refuses everyone else).
 * Dependencies: react, @phosphor-icons/react, @tanstack/react-router,
 *   src/data (backend type, errors, store), src/domain/gettingStarted.ts,
 *   ./design, ./SettingsBlock, src/styles/screens/getting-started.css.
 *
 * The facts are read from the server when the list opens and never kept on
 * the device, so a step shows as done only if the server said so when they
 * were read; offline there is nothing to show.
 */
import { useEffect, useState, type ReactNode } from "react";
import {
  CheckCircle,
  Circle,
  HourglassMedium,
  MinusCircle,
  WifiSlash,
} from "@phosphor-icons/react";
import { Link } from "@tanstack/react-router";
import type { Backend } from "../data/backend";
import { errorText, isStaleSave } from "../data/errors";
import { useWorkspace } from "../data/store";
import {
  firstAircraftFact,
  gettingStartedItems,
  gettingStartedProgress,
  type GettingStartedFacts,
  type GettingStartedItem,
  type GettingStartedState,
  type ServerGettingStartedFacts,
} from "../domain/gettingStarted";
import { Dialog, ProgressTrack, SectionHeading, StatusPill } from "./design";
import type { Tone } from "./design";
import { Block } from "./SettingsBlock";
import "../styles/screens/getting-started.css";

const TITLE = "Getting started";
const LOAD_ERROR = "Unable to check setup progress.";
const OFFLINE = "Connect to check setup progress.";
const STALE =
  "Someone else changed this list just now. Check it and try again.";
const SETTINGS_DESCRIPTION =
  "What this install still needs, checked when this list opens and after you hide or show it. A change saved elsewhere shows the next time it opens.";

// Each state in words and with its own icon, so it never rests on colour.
const STATES: Record<
  GettingStartedState,
  { word: string; tone: Tone; icon: typeof Circle }
> = {
  done: { word: "Done", tone: "good", icon: CheckCircle },
  todo: { word: "To do", tone: "warn", icon: Circle },
  waiting: { word: "Waiting", tone: "blue", icon: HourglassMedium },
  unavailable: { word: "Not available", tone: "neutral", icon: MinusCircle },
};

// The paths items link to; a hash names the Settings block.
const ITEM_PATHS = [
  "/settings",
  "/programs",
  "/admin",
  "/aircraft/setup",
] as const;

type Loaded = { facts: ServerGettingStartedFacts; at: number };

/**
 * The install's setup facts and the Getting started list judged from them,
 * loaded from the server while the device is connected.
 *
 * @returns `items` and `facts` (the server's with the active Flight
 *   Program's first aircraft), both undefined before they load and while
 *   offline; `error`, a failed load's message; and `reload`, which reads
 *   the facts again.
 */
export function useGettingStarted(): {
  items: GettingStartedItem[] | undefined;
  facts: GettingStartedFacts | undefined;
  error: string;
  reload(): void;
} {
  const { backend, online, connected, snapshot } = useWorkspace();
  const reachable = online && connected;
  const [loaded, setLoaded] = useState<Loaded>();
  const [error, setError] = useState("");
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (!backend || !reachable) return;
    let active = true;
    loadFacts(backend).then(
      (next) => {
        if (!active) return;
        setLoaded(next);
        setError("");
      },
      (e: unknown) => active && setError(errorText(e, LOAD_ERROR)),
    );
    return () => {
      active = false;
    };
  }, [backend, reachable, round]);
  const facts =
    reachable && loaded && snapshot
      ? { ...loaded.facts, firstAircraft: firstAircraftFact(snapshot) }
      : undefined;
  return {
    facts,
    items: facts && loaded && gettingStartedItems(facts, loaded.at),
    error: reachable ? error : "",
    reload: () => setRound((r) => r + 1),
  };
}

/**
 * The overview's Getting started card, for system administrators while the
 * install profile says it is shown (the overview decides).
 *
 * @returns The list with how many steps are done, or nothing before the
 *   facts load, when they fail to load, and offline. **Hide** hides it for the whole install; with
 *   steps still open it asks first.
 */
export function GettingStartedCard() {
  const { items, facts, reload } = useGettingStarted();
  const hide = useHide(facts, reload);
  const [asking, setAsking] = useState(false);
  // A failed load shows nothing here: the card is only a nudge, and
  // Settings → Organization shows the error with Try again.
  if (!items) return null;
  const { done, of } = gettingStartedProgress(items);
  const open = of - done;
  return (
    <section className="ds-section gs-card" aria-label={TITLE}>
      <SectionHeading
        title={TITLE}
        note={`${done} of ${of} done`}
        end={
          <button
            type="button"
            className="button small"
            aria-label="Hide Getting started"
            disabled={hide.busy}
            onClick={() => (open ? setAsking(true) : void hide.run(true))}
          >
            Hide
          </button>
        }
      />
      <ProgressTrack value={of ? done / of : 1} tone="good" thin />
      {open === 0 && <p className="gs-all-done">Everything is set up.</p>}
      <ItemList items={items} />
      <HideMessages error={hide.error} />
      {asking && (
        <HideDialog
          open={open}
          busy={hide.busy}
          onHide={() => void hide.run(true).then(() => setAsking(false))}
          onClose={() => setAsking(false)}
        />
      )}
    </section>
  );
}

/**
 * Settings → Organization's Getting started block: the whole list at any
 * time, with the button that hides it from the overview or shows it again.
 *
 * @returns The block at the `getting-started` anchor; offline, it says
 *   "Connect to check setup progress." and lists nothing.
 */
export function GettingStartedSettings() {
  const { items, facts, error, reload } = useGettingStarted();
  const hide = useHide(facts, reload);
  const reachable = useReachable();
  return (
    <Block
      id="getting-started"
      title={TITLE}
      description={SETTINGS_DESCRIPTION}
      side={facts && <OverviewToggle hidden={facts.hidden} hide={hide} />}
    >
      {items && <ItemList items={items} />}
      <SettingsMessages
        reachable={reachable}
        status={hide.status}
        error={hide.error || error}
        onRetry={error ? reload : undefined}
      />
    </Block>
  );
}

function OverviewToggle({
  hidden,
  hide,
}: {
  hidden: boolean;
  hide: ReturnType<typeof useHide>;
}) {
  return (
    <button
      type="button"
      className="button small"
      disabled={hide.busy}
      onClick={() => void hide.run(!hidden)}
    >
      {hidden ? "Show on the overview" : "Hide from the overview"}
    </button>
  );
}

function ItemList({ items }: { items: GettingStartedItem[] }) {
  return (
    <ul className="ds-rows gs-list">
      {items.map((item) => (
        <li key={item.key}>
          <ItemRow item={item} />
        </li>
      ))}
    </ul>
  );
}

function ItemRow({ item }: { item: GettingStartedItem }) {
  const { word, tone, icon } = STATES[item.state];
  return (
    <Link {...linkOf(item.href)} className="ds-row gs-row">
      <span>
        <strong>{item.label}</strong>
        <small>{item.detail}</small>
      </span>
      <StatusPill tone={tone} icon={icon}>
        {word}
      </StatusPill>
    </Link>
  );
}

function HideDialog(props: {
  open: number;
  busy: boolean;
  onHide: () => void;
  onClose: () => void;
}) {
  const steps = props.open === 1 ? "1 item is" : `${props.open} items are`;
  return (
    <Dialog
      title="Hide Getting started?"
      size="narrow"
      onClose={props.onClose}
      footer={
        <div className="form-footer">
          <button
            type="button"
            className="button primary"
            disabled={props.busy}
            onClick={props.onHide}
          >
            Hide the list
          </button>
          <button type="button" className="button" onClick={props.onClose}>
            Cancel
          </button>
        </div>
      }
    >
      <p>
        {steps} not done. You can show this list again in Settings →
        Organization.
      </p>
    </Dialog>
  );
}

function HideMessages({ error }: { error: string }): ReactNode {
  return (
    error && (
      <p role="alert" className="error">
        {error}
      </p>
    )
  );
}

function SettingsMessages(props: {
  reachable: boolean;
  status: string;
  error: string;
  onRetry?: () => void;
}) {
  return (
    <>
      {!props.reachable && (
        <p className="set-hint set-offline">
          <WifiSlash size={16} aria-hidden="true" /> {OFFLINE}
        </p>
      )}
      <p role="status" className="set-hint set-live">
        {props.status}
      </p>
      {props.error && (
        <div role="alert">
          <p className="error">{props.error}</p>
          {props.onRetry && (
            <button
              type="button"
              className="button small"
              onClick={props.onRetry}
            >
              Try again
            </button>
          )}
        </div>
      )}
    </>
  );
}

// Hiding names the version the facts were loaded at, so a choice made on a
// list someone else just changed is refused; the list then reloads.
function useHide(facts: GettingStartedFacts | undefined, reload: () => void) {
  const { backend } = useWorkspace();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  async function run(hidden: boolean) {
    if (!backend || !facts) return;
    setBusy(true);
    setStatus("");
    setError("");
    try {
      await backend.setGettingStartedHidden({ hidden, version: facts.version });
      setStatus(
        hidden ? "Hidden from the overview." : "Shown on the overview.",
      );
    } catch (e) {
      setError(isStaleSave(e) ? STALE : errorText(e));
    } finally {
      setBusy(false);
      reload();
    }
  }
  return { busy, status, error, run };
}

function useReachable() {
  const { online, connected } = useWorkspace();
  return online && connected;
}

// Read with the time it arrived, the moment backups are judged at.
async function loadFacts(backend: Backend): Promise<Loaded> {
  const facts = await backend.gettingStartedFacts();
  return { facts, at: Date.now() };
}

function linkOf(href: string) {
  const [path, hash] = href.split("#");
  const to = ITEM_PATHS.find((known) => known === path) ?? "/settings";
  return { to, hash };
}
