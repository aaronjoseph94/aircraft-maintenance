/**
 * Responsibility: Opens first-administrator setup and builds claim arguments
 *   for convex-test suites, as the deploy step and the setup screen do.
 * Layer: Test. Fixture for convex-test suites; never shipped.
 * Dependencies: convex-test, convex/schema.ts, convex/_generated,
 *   src/domain/setupCode.ts.
 */
import type { TestConvex } from "convex-test";
import type schema from "../../convex/schema";
import { internal } from "../../convex/_generated/api";
import {
  fingerprintOf,
  generateSetupCode,
  normalizeSetupCode,
  setupCodeHashes,
} from "../../src/domain/setupCode";

/** The account a claim creates unless a test overrides part of it. */
export const FIRST_ADMIN = {
  name: "First Administrator",
  email: "first@example.test",
  password: "Tarmac-sunrise gauge 4417",
};

/** Fields of the first administrator's account that a test overrides. */
export type SetupAccount = Partial<typeof FIRST_ADMIN>;

/**
 * Opens setup for a code, as the deploy step does from the customer's
 * fingerprint, so the code can be claimed.
 * @param t - The convex-test deployment.
 * @param code - The setup code, as typed or formatted; a new one by default.
 * @returns The code as given and when setup closes unclaimed.
 * @throws Error when the code is malformed; ConvexError when setup cannot open.
 */
export async function openSetup(
  t: TestConvex<typeof schema>,
  code: string = generateSetupCode(),
): Promise<{ code: string; expiresAt: number }> {
  const normalized = normalizeSetupCode(code);
  if (normalized === null)
    throw new Error("The fixture's setup code is malformed.");
  const fingerprint = fingerprintOf(await setupCodeHashes(normalized));
  const { expiresAt } = await t.mutation(internal.setupCode.open, {
    fingerprint,
  });
  return { code, expiresAt };
}

/**
 * Builds `setupCode.claim`'s arguments for a code and the first
 * administrator's account.
 * @param code - The setup code to claim with.
 * @param account - Fields that replace `FIRST_ADMIN`'s.
 * @returns The claim's arguments.
 */
export function claimArgs(code: string, account: SetupAccount = {}) {
  return { code, ...FIRST_ADMIN, ...account };
}

/**
 * Changes the code's last character, which only the verifier covers, so the
 * claim finds the pending code and spends one attempt. It swaps 0 and 1
 * because I, L and O would normalize back to the same code.
 * @param code - A setup code.
 * @returns The code with a wrong verifier.
 */
export function wrongVerifier(code: string): string {
  return code.slice(0, -1) + (code.endsWith("0") ? "1" : "0");
}

/**
 * Changes the code's first character, which the selector covers, so the
 * claim finds no pending code and spends no attempt.
 * @param code - A setup code.
 * @returns The code with a wrong selector.
 */
export function wrongSelector(code: string): string {
  return (code.startsWith("0") ? "1" : "0") + code.slice(1);
}
