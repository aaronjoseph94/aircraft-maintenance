/**
 * Responsibility: Makes the Ask AI sidebar modal while it covers part of the
 *   page: says when that is, shuts the rest of the page out, keeps Tab inside
 *   the sidebar and closes on Escape wherever focus is.
 * Layer: UI. Browser hooks for src/components/AskAI.tsx; no rendering.
 * Dependencies: react.
 *
 * Below 1200px the sidebar overlays the page (the phone sheet, the tablet
 * panel), so a keyboard or screen-reader user must not reach the controls
 * hidden under it (WCAG 2.4.3 focus order, 2.4.11 focus not obscured). From
 * 1200px the page makes room beside it and stays live, so modality follows
 * the width, not the device: keep OVERLAY_QUERY in step with the 1200px rule
 * in src/styles/askAi.css.
 */
import { useEffect, useRef, useSyncExternalStore, type RefObject } from "react";

const OVERLAY_QUERY = "(max-width: 1199px)";
const FOCUSABLE =
  'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';
// Body children that draw nothing, so there is nothing to shut out.
const NOT_DRAWN = new Set(["SCRIPT", "STYLE", "LINK", "NOSCRIPT"]);

/**
 * Whether the sidebar is modal at the current width, and makes it so: while
 * it is, everything else on the page is inert, Tab and Shift+Tab loop inside
 * the sidebar, and Escape closes it even when focus has fallen to the page
 * body. Wider than that it does nothing and the page stays live.
 *
 * @param panel - The sidebar's element.
 * @param onClose - Closes the sidebar; the latest one is always used.
 * @returns True while modal, for `aria-modal`. False without a window, as in
 *   server rendering.
 */
export function useSidebarModal(
  panel: RefObject<HTMLElement | null>,
  onClose: () => void,
): boolean {
  const modal = useSyncExternalStore(
    subscribeOverlay,
    readOverlay,
    () => false,
  );
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);
  useEffect(() => {
    const element = panel.current;
    if (!modal || !element) return;
    return holdPage(element, () => onCloseRef.current());
  }, [panel, modal]);
  return modal;
}

function readOverlay(): boolean {
  return window.matchMedia(OVERLAY_QUERY).matches;
}

function subscribeOverlay(notify: () => void): () => void {
  const query = window.matchMedia(OVERLAY_QUERY);
  query.addEventListener("change", notify);
  return () => query.removeEventListener("change", notify);
}

// Shuts the page out and takes the keys; the returned function gives both
// back. Focus is brought in when it was on the page, since an inert control
// cannot keep it.
function holdPage(element: HTMLElement, close: () => void): () => void {
  const hadFocus = element.contains(document.activeElement);
  const release = shutOutPage(element);
  if (!hadFocus) focusStops(element)[0]?.focus();
  function onKey(event: KeyboardEvent) {
    if (event.key === "Tab") loopTab(event, element);
    if (event.key !== "Escape" || event.defaultPrevented) return;
    event.preventDefault();
    close();
  }
  document.addEventListener("keydown", onKey);
  return () => {
    document.removeEventListener("keydown", onKey);
    release();
  };
}

function shutOutPage(element: HTMLElement): () => void {
  const shut = Array.from(document.body.children)
    .filter(
      (child): child is HTMLElement =>
        child instanceof HTMLElement &&
        !NOT_DRAWN.has(child.tagName) &&
        !child.contains(element),
    )
    .map((child) => ({ child, wasInert: child.inert }));
  for (const { child } of shut) child.inert = true;
  return () => {
    for (const { child, wasInert } of shut) child.inert = wasInert;
  };
}

function focusStops(element: HTMLElement): HTMLElement[] {
  return Array.from(element.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (stop) => stop.getClientRects().length > 0,
  );
}

// Tab from the last control goes to the first and Shift+Tab from the first to
// the last; focus that has fallen outside is brought back in.
function loopTab(event: KeyboardEvent, element: HTMLElement) {
  const stops = focusStops(element);
  const first = stops[0];
  const last = stops[stops.length - 1];
  if (!first) return;
  const active = document.activeElement;
  const outside = !element.contains(active);
  const wrapBack = event.shiftKey && (outside || active === first);
  const wrapOn = !event.shiftKey && (outside || active === last);
  if (!wrapBack && !wrapOn) return;
  event.preventDefault();
  (wrapBack ? last : first).focus();
}
