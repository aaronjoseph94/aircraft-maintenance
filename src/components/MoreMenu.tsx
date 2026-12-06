/**
 * Responsibility: A "More" overflow menu: a ⋯ button that opens a short
 *   menu of a row's occasional actions.
 * Layer: UI. React component; holds no rules and reads no data.
 * Dependencies: react, @phosphor-icons/react, ./moreMenu.css.
 *
 * Built on the native popover, as HelpTip is: it sits in the top layer, so a
 * table card's overflow never clips it, and Escape or a tap elsewhere closes
 * it with focus back on the button. The items stay mounted while it is
 * closed, so a dialog an item opened outlives the menu.
 */
import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { DotsThree } from "@phosphor-icons/react";
import "./moreMenu.css";

/**
 * The props that make a button an item of a {@link MoreMenu}: spread them on
 * each action passed as its children.
 */
export const MENU_ITEM = {
  role: "menuitem",
  className: "more-menu-item",
} as const;

// Space kept between the menu and its button, and the screen edge.
const BUTTON_GAP = 6;
const EDGE_GAP = 8;
const ENABLED_ITEMS = '[role="menuitem"]:not(:disabled)';

/**
 * A ⋯ button and the menu of actions it opens, right-aligned under it (above
 * it near the bottom of the screen).
 *
 * @param props.label - Names the button and the menu, such as "More actions
 *   for Caravan IPC"; the button's tooltip reads "More actions".
 * @param props.children - The actions: buttons carrying {@link MENU_ITEM}.
 *   Choosing one closes the menu and returns focus to the button, so a
 *   dialog it opens hands focus back there.
 * @returns The button, with `aria-haspopup` and `aria-expanded`, and the
 *   menu. Opening focuses the first enabled item; the arrow keys, Home and
 *   End move between enabled items, and Tab closes the menu.
 */
export function MoreMenu({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const { open, onToggle } = useOpenState(button, menu);
  return (
    <>
      <MoreButton button={button} menuId={id} open={open} label={label} />
      <div
        ref={menu}
        id={id}
        popover="auto"
        role="menu"
        aria-label={label}
        tabIndex={-1}
        className="more-menu"
        onToggle={onToggle}
        onKeyDown={(e) => moveFocus(e, menu.current)}
        onClick={(e) => closeOnChoice(e, menu.current, button.current)}
      >
        {children}
      </div>
    </>
  );
}

function MoreButton({
  button,
  menuId,
  open,
  label,
}: {
  button: RefObject<HTMLButtonElement | null>;
  menuId: string;
  open: boolean;
  label: string;
}) {
  return (
    <button
      ref={button}
      type="button"
      className="button small more-menu-button"
      popoverTarget={menuId}
      aria-haspopup="menu"
      aria-expanded={open}
      aria-controls={open ? menuId : undefined}
      aria-label={label}
      title="More actions"
    >
      <DotsThree size={20} weight="regular" aria-hidden="true" />
    </button>
  );
}

// Mirrors the popover's state for `aria-expanded`; on opening places the
// menu and focuses its first enabled item, or the menu itself when every
// item is disabled (offline), so a screen reader still announces it.
function useOpenState(
  button: RefObject<HTMLButtonElement | null>,
  menu: RefObject<HTMLDivElement | null>,
) {
  const [open, setOpen] = useState(false);
  useCloseOnScroll(open, menu);
  function onToggle(event: { newState: string }) {
    const opening = event.newState === "open";
    setOpen(opening);
    if (!opening || !button.current || !menu.current) return;
    placeMenu(menu.current, button.current);
    const first = menu.current.querySelector<HTMLElement>(ENABLED_ITEMS);
    (first ?? menu.current).focus();
  }
  return { open, onToggle };
}

// A fixed menu would float away from its row as the page scrolls.
function useCloseOnScroll(
  open: boolean,
  menu: RefObject<HTMLDivElement | null>,
) {
  useEffect(() => {
    if (!open) return;
    const close = (event: Event) => {
      if (event.target !== menu.current) menu.current?.hidePopover();
    };
    window.addEventListener("scroll", close, { capture: true, passive: true });
    return () => window.removeEventListener("scroll", close, { capture: true });
  }, [open, menu]);
}

// React bubbles events from a dialog an item portalled out of the menu, so
// only events from the menu's own elements count. Focus is returned
// explicitly: Safari does not focus a clicked button, so the popover alone
// could hand it to the page body.
function closeOnChoice(
  event: MouseEvent,
  menu: HTMLElement | null,
  button: HTMLElement | null,
) {
  const target = event.target as Element;
  if (!menu?.contains(target) || !target.closest('[role="menuitem"]')) return;
  menu.hidePopover();
  button?.focus();
}

function moveFocus(event: KeyboardEvent, menu: HTMLElement | null) {
  if (!menu?.contains(event.target as Node)) return;
  if (event.key === "Tab") return menu.hidePopover();
  const items = [...menu.querySelectorAll<HTMLElement>(ENABLED_ITEMS)];
  const next = nextIndex(event.key, items.indexOf(event.target as HTMLElement));
  if (next === null || !items.length) return;
  event.preventDefault();
  items[(next + items.length) % items.length].focus();
}

// The item to focus for a key, before wrapping: -1 is the last item.
function nextIndex(key: string, current: number): number | null {
  if (key === "ArrowDown") return current + 1;
  if (key === "ArrowUp") return current < 0 ? -1 : current - 1;
  if (key === "Home") return 0;
  if (key === "End") return -1;
  return null;
}

// getBoundingClientRect measures screen pixels, but top and left are read in
// the page's zoom (the "Larger text" setting zooms <html>), so they are
// divided back, as HelpTip does.
function placeMenu(menu: HTMLElement, button: HTMLElement) {
  const zoom = parseFloat(getComputedStyle(document.documentElement).zoom) || 1;
  const anchor = button.getBoundingClientRect();
  const { width, height } = menu.getBoundingClientRect();
  const maxLeft = window.innerWidth - width - EDGE_GAP;
  const left = Math.max(EDGE_GAP, Math.min(anchor.right - width, maxLeft));
  const fitsBelow =
    anchor.bottom + BUTTON_GAP + height <= window.innerHeight - EDGE_GAP;
  const top = fitsBelow
    ? anchor.bottom + BUTTON_GAP
    : Math.max(EDGE_GAP, anchor.top - BUTTON_GAP - height);
  menu.style.left = `${left / zoom}px`;
  menu.style.top = `${top / zoom}px`;
}
