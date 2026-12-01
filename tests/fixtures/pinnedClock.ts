/**
 * Responsibility: Runs a Vitest suite at a fixed instant, so fixtures with
 *   fixed dates do not age out of the windows the code applies to now.
 * Layer: Test. Fixture for vitest suites; never shipped in the build.
 * Dependencies: vitest.
 */
import { afterEach, beforeEach, vi } from "vitest";

/**
 * Pins `Date` to `at` before each test of the calling file or describe
 * block and restores the real clock after it. Only `Date` is faked, so
 * timers and promises run as usual.
 *
 * @param at - An ISO 8601 date and time, such as "2026-11-19T00:00:00Z";
 *   without an offset it is local time.
 * @throws {Error} When `at` does not parse as a date.
 */
export function pinClock(at: string): void {
  const now = Date.parse(at);
  if (Number.isNaN(now)) throw new Error(`pinClock: "${at}" is not a date.`);
  beforeEach(() => {
    vi.useFakeTimers({ now, toFake: ["Date"] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });
}
