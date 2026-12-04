/**
 * Responsibility: Pins each Flight Program's share of the day's immediate
 *   urgent-alert emails and the warning system administrators get when a
 *   program's share holds an email back.
 * Layer: Test. Vitest over pure domain functions.
 * Dependencies: src/domain/alerts.ts, src/domain/alertDigest.ts.
 */
import { expect, it } from "vitest";
import {
  IMMEDIATE_EMAIL_SHARE_FLOOR,
  IMMEDIATE_EMAILS_PER_DAY,
  immediateEmailShare,
} from "./alerts";
import { shareReachedEmail } from "./alertDigest";

it("splits the day's immediate emails equally between active programs, never below the floor", () => {
  expect(IMMEDIATE_EMAILS_PER_DAY).toBe(60);
  expect(IMMEDIATE_EMAIL_SHARE_FLOOR).toBe(10);
  expect([0, 1, 2, 3, 4, 5, 6, 7, 20].map(immediateEmailShare)).toEqual([
    60, 60, 30, 20, 15, 12, 10, 10, 10,
  ]);
});

it("warns that a program's share is spent, naming the share, the total and the digest", () => {
  const email = shareReachedEmail("Charter <ops>\nB", 30, {
    siteUrl: "https://app.example.test/",
    zone: "America/Chicago",
  });
  expect(email.subject).toBe(
    "System: Charter <ops> B reached its share of urgent alert emails",
  );
  expect(email.text).toContain(
    "Charter <ops> B has sent its 30 immediate urgent-alert emails for today, its share of the deployment's 60.",
  );
  expect(email.text).toContain(
    "wait for the daily digest at about 08:00 Central Time (America/Chicago); the bell and alerts on devices are not held back. Shares start again at 00:00 UTC.",
  );
  expect(email.text).toContain("https://app.example.test/settings#system");
  expect(email.html).toContain("Charter &lt;ops&gt; B");
  expect(email.html).not.toContain("<ops>");
});
