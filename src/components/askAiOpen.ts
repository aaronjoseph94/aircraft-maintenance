/**
 * Responsibility: Holds whether the Ask AI sidebar is open and which top-bar
 *   button opened it, and hands the top-bar buttons what they need to toggle
 *   it.
 * Layer: UI. React state and context for src/components/AskAI.tsx; no
 *   rendering.
 * Dependencies: react.
 *
 * The state lives above the top bars because the shell swaps its desktop bar
 * for its phone bar when the window crosses 760px (a phone turning to
 * landscape), and a button's own state would be lost with it.
 */
import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";

/** What a top-bar Ask AI button reads and calls. */
export interface AskAIControl {
  /** Whether the sidebar is open. */
  open: boolean;
  /** The element id the open sidebar carries, for `aria-controls`. */
  sidebarId: string;
  /** The mounted top-bar button, which the sidebar returns focus to. */
  opener: HTMLButtonElement | null;
  /** Opens the sidebar, or closes it when it is open. */
  toggle: () => void;
  /** Closes the sidebar, and returns focus to the opener. */
  close: () => void;
  /** Registers the button that is on screen; a ref callback. */
  setOpener: (button: HTMLButtonElement | null) => void;
}

/** The sidebar's control, from the nearest Ask AI host. */
export const AskAIContext = createContext<AskAIControl | null>(null);

/**
 * The state behind a host: open or not, the opener, and focus returning to
 * the opener when the sidebar closes.
 *
 * @returns The control to share with the top-bar buttons.
 */
export function useAskAIState(): AskAIControl {
  const [open, setOpen] = useState(false);
  const [opener, setOpener] = useState<HTMLButtonElement | null>(null);
  const wasOpen = useRef(false);
  const sidebarId = useId();
  // After the sidebar has let go of the page: on a phone the button is inert
  // while the sheet covers it and cannot take focus before then.
  useEffect(() => {
    if (wasOpen.current && !open) opener?.focus({ preventScroll: true });
    wasOpen.current = open;
  }, [open, opener]);
  return {
    open,
    sidebarId,
    opener,
    toggle: () => setOpen((was) => !was),
    close: () => setOpen(false),
    setOpener,
  };
}

/**
 * The control a top-bar button works through.
 *
 * @returns The control of the nearest host.
 * @throws {Error} "The Ask AI button must be inside an Ask AI host." when
 *   there is none, which is a mistake in the page's layout, not a state.
 */
export function useAskAIControl(): AskAIControl {
  const control = useContext(AskAIContext);
  if (!control)
    throw new Error("The Ask AI button must be inside an Ask AI host.");
  return control;
}
