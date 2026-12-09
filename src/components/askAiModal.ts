/**
 * Responsibility: Makes the Ask AI sidebar modal while it covers part of the
 *   page: says when that is, shuts the page out except the top bar, keeps Tab
 *   inside the sidebar, and closes it on Escape or on going to another page.
 * Layer: UI. Browser hooks for src/components/AskAI.tsx; no rendering.
 * Dependencies: react, @tanstack/react-router.
 *
 * Below 1200px the sidebar overlays the page (the phone sheet, the tablet
 * panel), so a keyboard or screen-reader user must not reach the controls
 * hidden under it (WCAG 2.4.3 focus order, 2.4.11 focus not obscured). From
 * 1200px the page makes room beside it and stays live, so modality follows
 * the width, not the device: keep OVERLAY_QUERY in step with the 1200px rule
 * in src/styles/askAi.css. The top bar sits above the sidebar and is drawn
 * as live, so it is left live where it is in view; a phone's sheet covers it.
 */
import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import type { RefObject } from "react";
import { useRouterState } from "@tanstack/react-router";

const OVERLAY_QUERY = "(max-width: 1199px)";
const FOCUSABLE =
  'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';
// Body children that draw nothing, so there is nothing to shut out.
const NOT_DRAWN = new Set(["SCRIPT", "STYLE", "LINK", "NOSCRIPT"]);

/**
 * Whether the sidebar is modal at the current width, and makes it so: while
 * it is, the page is inert except the top bar, Tab and Shift+Tab loop inside
 * the sidebar, and Escape closes it even when focus has fallen to the page
 * body. Going to another page closes it, so what replaces the page it covered
 * is never left live under it. Wider than that it does nothing and the page
 * stays live.
 *
 * Focus on the live top bar, or in a menu or dialog it opened, is that part's
 * own: Tab and Escape there are not taken.
 *
 * @param panel - The sidebar's element.
 * @param onClose - Closes the sidebar; the latest one is always used.
 * @param liveBar - The top bar, to leave live, or null where the sidebar
 *   covers it too.
 * @returns True while modal, for `aria-modal`. False without a window, as in
 *   server rendering.
 */
export function useSidebarModal(
  panel: RefObject<HTMLElement | null>,
  onClose: () => void,
  liveBar: Element | null,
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
  const close = useCallback(() => onCloseRef.current(), []);
  useCloseOnNavigation(modal, close);
  useEffect(() => {
    const element = panel.current;
    if (!modal || !element) return;
    return holdPage(element, liveBar, close);
  }, [panel, modal, liveBar, close]);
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

// A link in the live top bar is the way to another page from under the
// sidebar; the page it brings is new, so it would not be shut out.
function useCloseOnNavigation(modal: boolean, close: () => void) {
  const href = useRouterState({ select: (state) => state.location.href });
  const seen = useRef(href);
  useEffect(() => {
    if (href === seen.current) return;
    seen.current = href;
    if (modal) close();
  }, [href, modal, close]);
}

// Shuts the page out and takes the keys; the returned function gives both
// back. Focus is brought in when it sat on something now shut out, since an
// inert control cannot keep it.
function holdPage(
  element: HTMLElement,
  liveBar: Element | null,
  close: () => void,
): () => void {
  const release = shutOutPage(element, liveBar);
  const active = document.activeElement;
  if (!element.contains(active) && !focusIsElsewhere(element))
    focusStops(element)[0]?.focus();
  function onKey(event: KeyboardEvent) {
    if (focusIsElsewhere(element)) return;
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

// Everything on the page but the sidebar's own branch and the live top bar,
// found by going down through whatever holds the bar. Parts added later, such
// as a menu the bar opens, are not shut out: they belong to the live bar.
function shutOutPage(element: HTMLElement, liveBar: Element | null) {
  const shut = pageParts(document.body, element, liveBar).map((child) => ({
    child,
    wasInert: child.inert,
  }));
  for (const { child } of shut) child.inert = true;
  return () => {
    for (const { child, wasInert } of shut) child.inert = wasInert;
  };
}

function pageParts(
  parent: Element,
  sidebar: Element,
  liveBar: Element | null,
): HTMLElement[] {
  return Array.from(parent.children).flatMap((child) => {
    if (!(child instanceof HTMLElement) || NOT_DRAWN.has(child.tagName))
      return [];
    if (child === liveBar || child.contains(sidebar)) return [];
    return liveBar && child.contains(liveBar)
      ? pageParts(child, sidebar, liveBar)
      : [child];
  });
}

// True when focus is on a live part outside the sidebar: the top bar, or a
// menu or dialog it opened. Focus on the body or on a shut-out part is not.
function focusIsElsewhere(element: HTMLElement): boolean {
  const active = document.activeElement;
  if (!active || active === document.body || element.contains(active))
    return false;
  return !active.closest("[inert]");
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
