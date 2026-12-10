/**
 * Responsibility: Keeps a closed overlay mounted, inert and hidden from
 *   assistive technology while its exit animation plays, then unmounts it.
 * Layer: UI. One React hook and its types; no workspace data, no markup.
 * Dependencies: react.
 *
 * The exit is the `.closing` rule on the overlay's root (src/styles/tokens.css
 * has the exit keyframes). One hook owns the timing, so no overlay keeps a
 * timer of its own.
 */
import { useEffect, useState, type AnimationEvent } from "react";

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";
// Unmounts a closing overlay whose animationend never comes (a hidden tab
// pauses animations): the longest exit, --dur-exit, plus slack.
const EXIT_FALLBACK_MS = 400;
// Every exit keyframe in tokens.css (fade-out, pop-out, sheet-out, drop-out).
const EXIT_ANIMATION_SUFFIX = "-out";

/** An overlay's place in its open and close, from {@link usePresence}. */
export interface Presence {
  /** Render the overlay: it is open, or still playing its exit. */
  mounted: boolean;
  /** The exit is playing: give the overlay's root the `closing` class. */
  closing: boolean;
  /**
   * Counts openings. Key the overlay by it, so reopening during the exit
   * mounts a fresh one: focus moves in again and its form starts afresh.
   */
  generation: number;
  /** Spread on the overlay's root: inert and hidden while it closes. */
  exitProps: {
    inert: boolean;
    "aria-hidden"?: true;
    onAnimationEnd: (e: AnimationEvent<HTMLElement>) => void;
  };
}

/**
 * Keeps an overlay mounted after it is closed until the exit animation on
 * its root (its `.closing` rule) ends, so it eases away instead of
 * vanishing.
 *
 * @param open - Whether the overlay is open.
 * @returns `mounted` turns false when the root's own exit animation ends (a
 *   child's or the enter animation's does not count), after 400ms if none
 *   ends, or at once under
 *   prefers-reduced-motion, which stops every animation. Opening again
 *   during the exit cancels it and counts a new `generation`.
 */
export function usePresence(open: boolean): Presence {
  const [closing, setClosing] = useState(false);
  const [wasOpen, setWasOpen] = useState(open);
  const [generation, setGeneration] = useState(0);
  if (open !== wasOpen) {
    setWasOpen(open);
    setClosing(!open && !prefersReducedMotion());
    if (open) setGeneration(generation + 1);
  }
  useEffect(() => {
    if (!closing) return;
    const timer = setTimeout(() => setClosing(false), EXIT_FALLBACK_MS);
    return () => clearTimeout(timer);
  }, [closing]);
  return {
    mounted: open || closing,
    closing,
    generation,
    exitProps: {
      inert: closing,
      "aria-hidden": closing || undefined,
      // Only while closing: even a no-op update stays queued in React, then
      // replays after the update that starts the exit and cancels it.
      onAnimationEnd: (e) => {
        if (closing && endsOwnExit(e)) setClosing(false);
      },
    },
  };
}

// The root's own exit, not a child's, and not the enter animation, whose end
// is sometimes delivered late, after the exit has begun.
function endsOwnExit(e: AnimationEvent<HTMLElement>): boolean {
  return (
    e.target === e.currentTarget &&
    e.animationName.endsWith(EXIT_ANIMATION_SUFFIX)
  );
}

// tokens.css turns every animation off under this query, so no exit would
// end; the overlay closes at once instead.
function prefersReducedMotion(): boolean {
  if (typeof window === "undefined") return false;
  return window.matchMedia?.(REDUCED_MOTION_QUERY).matches ?? false;
}
