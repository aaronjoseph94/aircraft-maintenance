/**
 * Responsibility: Pins that legalTexts.versions checks for a system
 *   administrator itself, not only through the shared version reader.
 * Layer: Test. convex-test suite; never shipped in the build.
 * Dependencies: vitest, convex/legalTexts.ts, convex/settingVersions.ts
 *   (mocked), convex/_generated, tests/fixtures/sampleRoles.ts.
 */
import { ConvexError } from "convex/values";
import { expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import { seedSampleRoles } from "../tests/fixtures/sampleRoles";

// The shared reader's own check is replaced by none, so only the query's
// check stands between a member and who published each version, and why.
// A later change to the reader then cannot open the list.
vi.mock("./settingVersions", async (importOriginal) => {
  const real = await importOriginal<typeof import("./settingVersions")>();
  return { ...real, listVersions: vi.fn(async () => []) };
});

const NOT_ADMINS = [
  "observer",
  "pilot",
  "tech",
  "manager",
  "owner",
  "retiredBoard",
] as const;

it("refuses everyone but a system administrator without the reader's own check", async () => {
  const roles = await seedSampleRoles();
  for (const name of NOT_ADMINS) {
    const call = roles[name].query(api.legalTexts.versions, {
      kind: "privacyNotice",
    });
    await expect(call).rejects.toBeInstanceOf(ConvexError);
    await expect(call).rejects.toMatchObject({
      data: "Administrator permission required.",
    });
  }
  await expect(
    roles.t.query(api.legalTexts.versions, { kind: "termsOfUse" }),
  ).rejects.toThrow("An active account and session are required.");
  expect(
    await roles.root.query(api.legalTexts.versions, { kind: "termsOfUse" }),
  ).toEqual([]);
});
