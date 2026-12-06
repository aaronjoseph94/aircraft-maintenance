/**
 * Responsibility: How a panel that opens under its trigger closes and takes
 *   the keyboard: Escape, a click or focus outside it, and arrow keys
 *   between its controls.
 * Layer: UI. A hook and DOM helpers for the shell's menu and account panels.
 * Dependencies: react.
 */
import { useEffect, type RefObject } from "react";

const STEP_BY_KEY: Record<string, number> = {
  ArrowDown: 1,
  ArrowRight: 1,
  ArrowUp: -1,
  ArrowLeft: -1,
};

/**
 * Closes an open panel on Escape and when a click or the keyboard focus
 * lands outside its container. A dialog opened from the panel is part of
 * it: nothing inside a dialog closes the panel, and Escape there is the
 * dialog's own.
 *
 * @param container - Holds the trigger and the panel.
 * @param open - Whether the panel is shown; closed, nothing is listened for.
 * @param close - Called with true when focus should return to the trigger
 *   (Escape), false when the person has already moved on.
 */
export function usePanelDismiss(
  container: RefObject<HTMLElement | null>,
  open: boolean,
  close: (returnFocus: boolean) => void,
): void {
  useEffect(() => {
    if (!open) return;
    const leave = (event: Event) => {
      if (isOutside(container.current, event.target)) close(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !inDialog(event.target)) close(true);
    };
    document.addEventListener("pointerdown", leave);
    document.addEventListener("focusin", leave);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", leave);
      document.removeEventListener("focusin", leave);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [container, open, close]);
}

/**
 * Moves focus between a panel's controls with the arrow keys, Home and End,
 * wrapping at either end; Tab keeps working as everywhere else.
 *
 * @param panel - The panel, once mounted.
 * @param selector - Matches the panel's controls, in reading order.
 */
export function useArrowKeys(
  panel: RefObject<HTMLElement | null>,
  selector: string,
): void {
  useEffect(() => {
    const element = panel.current;
    if (!element) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const controls = [...element.querySelectorAll<HTMLElement>(selector)];
      const target = arrowTarget(controls, event.key);
      if (!target) return;
      // Handled here, so the key does not also scroll the panel.
      event.preventDefault();
      target.focus();
    };
    element.addEventListener("keydown", onKeyDown);
    return () => element.removeEventListener("keydown", onKeyDown);
  }, [panel, selector]);
}

function arrowTarget(controls: HTMLElement[], key: string) {
  if (key === "Home") return controls[0];
  if (key === "End") return controls.at(-1);
  const step = STEP_BY_KEY[key];
  if (!step || !controls.length) return undefined;
  const at = controls.indexOf(document.activeElement as HTMLElement);
  // From outside the list, Down starts at the top and Up at the bottom.
  if (at < 0) return step > 0 ? controls[0] : controls.at(-1);
  return controls[(at + step + controls.length) % controls.length];
}

function isOutside(container: HTMLElement | null, target: EventTarget | null) {
  if (!(target instanceof Node) || inDialog(target)) return false;
  return !container?.contains(target);
}

function inDialog(target: EventTarget | null) {
  return target instanceof Element && !!target.closest("dialog");
}
