/**
 * Responsibility: A help tip: a small "?" button that opens a short panel of
 *   guidance beside the thing it explains, or as a bottom sheet on a phone.
 * Layer: UI. React component; holds no rules and reads no data.
 * Dependencies: react, src/styles/helpTip.css.
 *
 * A toggletip on the native popover, as TermTip is: the button opens and
 * closes it, Escape and a tap elsewhere close it, and it sits in the top
 * layer, so it shows above dialogs and never widens the page.
 */
import {
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import "../styles/helpTip.css";

// Space kept between the panel and the screen edge, below the button and
// beside the control it explains.
const EDGE_GAP = 8;
const BELOW_GAP = 6;
const BESIDE_GAP = 12;
// Narrower than this the guidance reads as a ribbon, so a panel that cannot
// have it beside its control opens as a bottom sheet instead.
const MIN_BESIDE_WIDTH = 280;

/**
 * A "?" button and the guidance it opens.
 *
 * @param props.label - Names the button and the panel, such as "Reading
 *   this table".
 * @param props.children - The guidance.
 * @param props.explains - The control the guidance is about. When given,
 *   the panel opens beside it where the screen has room, and as a bottom
 *   sheet where it has not, so the panel never covers it. Without it the
 *   panel opens below the button.
 * @returns The button, with `aria-expanded`, and its panel. Opening moves
 *   focus into the panel so a screen reader reads it; Escape closes it and
 *   the browser returns focus to the button.
 */
export function HelpTip({ label, children, explains }: HelpTipProps) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const { open, onToggle } = useOpenState(button, panel, explains);
  return (
    <span className="help-tip">
      <button
        ref={button}
        type="button"
        className="help-tip-button"
        popoverTarget={id}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-label={label}
      >
        <span aria-hidden="true">?</span>
      </button>
      <div
        ref={panel}
        id={id}
        popover="auto"
        role="group"
        aria-label={label}
        tabIndex={-1}
        className="help-tip-panel"
        onToggle={onToggle}
      >
        {children}
      </div>
    </span>
  );
}

interface HelpTipProps {
  label: string;
  children: ReactNode;
  explains?: RefObject<HTMLElement | null>;
}

// Mirrors the popover's state for `aria-expanded`, and on opening places the
// panel and moves focus into it so a screen reader reads it.
function useOpenState(
  button: RefObject<HTMLButtonElement | null>,
  panel: RefObject<HTMLDivElement | null>,
  explains?: RefObject<HTMLElement | null>,
) {
  const [open, setOpen] = useState(false);
  useCloseOnScroll(open, panel);
  function onToggle(event: { newState: string }) {
    const opening = event.newState === "open";
    setOpen(opening);
    if (!opening || !button.current || !panel.current) return;
    placePanel(panel.current, button.current, explains?.current);
    // The panel is already placed on screen; a scroll to it would close it.
    panel.current.focus({ preventScroll: true });
  }
  return { open, onToggle };
}

// A fixed panel would float away from its button as the page scrolls; a
// scroll inside the panel, or in a scroller within its guidance (a long list
// on a small phone), keeps it.
function useCloseOnScroll(
  open: boolean,
  panel: RefObject<HTMLDivElement | null>,
) {
  useEffect(() => {
    if (!open) return;
    const close = (event: Event) => {
      const inside =
        event.target instanceof Node && panel.current?.contains(event.target);
      if (!inside) panel.current?.hidePopover();
    };
    window.addEventListener("scroll", close, { capture: true, passive: true });
    return () => window.removeEventListener("scroll", close, { capture: true });
  }, [open, panel]);
}

function placePanel(
  panel: HTMLElement,
  button: HTMLElement,
  explains: HTMLElement | null | undefined,
) {
  panel.removeAttribute("data-sheet");
  panel.style.maxWidth = "";
  if (!explains) return placeNearButton(button, panel);
  if (placeBeside(explains, panel)) return;
  panel.setAttribute("data-sheet", "");
  panel.style.left = "";
  panel.style.top = "";
}

// getBoundingClientRect measures screen pixels, but top, left and max-width
// are read in the page's zoom (the "Larger text" setting zooms <html>), so
// they are divided back.
function pageZoom(): number {
  return parseFloat(getComputedStyle(document.documentElement).zoom) || 1;
}

// Below the button, or above it near the bottom of the screen, and inside
// the screen's width.
function placeNearButton(button: HTMLElement, panel: HTMLElement) {
  const zoom = pageZoom();
  const anchor = button.getBoundingClientRect();
  const { width, height } = panel.getBoundingClientRect();
  const maxLeft = window.innerWidth - width - EDGE_GAP;
  const left = Math.max(EDGE_GAP, Math.min(anchor.left, maxLeft));
  const fitsBelow =
    anchor.bottom + BELOW_GAP + height <= window.innerHeight - EDGE_GAP;
  const top = fitsBelow
    ? anchor.bottom + BELOW_GAP
    : Math.max(EDGE_GAP, anchor.top - BELOW_GAP - height);
  panel.style.left = `${left / zoom}px`;
  panel.style.top = `${top / zoom}px`;
}

// On the wider side of the control, top-aligned with it and kept on screen.
// Returns false when neither side has room for a readable panel.
function placeBeside(target: HTMLElement, panel: HTMLElement): boolean {
  const zoom = pageZoom();
  const box = target.getBoundingClientRect();
  const roomRight = window.innerWidth - box.right - BESIDE_GAP - EDGE_GAP;
  const roomLeft = box.left - BESIDE_GAP - EDGE_GAP;
  const room = Math.max(roomRight, roomLeft);
  if (room < MIN_BESIDE_WIDTH) return false;
  panel.style.maxWidth = `min(var(--help-tip-width), ${room / zoom}px)`;
  const { width, height } = panel.getBoundingClientRect();
  const left =
    roomRight >= roomLeft
      ? box.right + BESIDE_GAP
      : box.left - BESIDE_GAP - width;
  const maxTop = window.innerHeight - height - EDGE_GAP;
  const top = Math.max(EDGE_GAP, Math.min(box.top, maxTop));
  panel.style.left = `${left / zoom}px`;
  panel.style.top = `${top / zoom}px`;
  return true;
}
