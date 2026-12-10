/**
 * Responsibility: Pins the legal texts' server: the public read of the
 *   current version without who published it, numbered append-only
 *   versions, each publish refusal writing nothing, system administrators
 *   only, one audit row per publish, and the versions list with a damaged
 *   row shown as damaged.
 * Layer: Test. convex-test suite; never shipped in the build.
 * Dependencies: convex/values, vitest, convex/legalTexts.ts,
 *   convex/_generated, src/domain (legalTexts, rejection, settingVersions),
 *   tests/fixtures/sampleRoles.ts.
 */
import { ConvexError } from "convex/values";
import { afterEach, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import type { LegalKind } from "../src/domain/legalTexts";
import { STALE_RECORD_MESSAGE } from "../src/domain/rejection";
import { settingTable } from "../src/domain/settingVersions";
import {
  seedSampleRoles,
  type SampleRoles,
} from "../tests/fixtures/sampleRoles";

const ADMIN_ONLY = "Administrator permission required.";
const NO_SESSION = "An active account and session are required.";
const TEXT = "# Privacy notice\n\nWe keep maintenance records.";
const REASON = "First version";
const NOT_ADMINS = [
  "observer",
  "pilot",
  "tech",
  "manager",
  "owner",
  "retiredBoard",
] as const;

type Caller = SampleRoles["root"];

function publish(
  caller: Caller,
  change: Partial<{
    kind: LegalKind;
    text: string;
    reason: string;
    version: number;
  }> = {},
) {
  return caller.mutation(api.legalTexts.publish, {
    kind: "privacyNotice",
    text: TEXT,
    reason: REASON,
    version: 0,
    ...change,
  });
}

async function expectRefusal(call: Promise<unknown>, message: string) {
  const error = await call.then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  expect(error).toBeInstanceOf(ConvexError);
  expect(error).toMatchObject({ data: message });
}

function stored({ t }: SampleRoles, kind: LegalKind = "privacyNotice") {
  return t.run(async (ctx) => ({
    versions: await ctx.db.query(settingTable(kind)).collect(),
    audit: (await ctx.db.query("audit").collect()).filter((row) =>
      ["privacy-notice", "terms-of-use"].includes(row.entityUuid),
    ),
  }));
}

afterEach(() => {
  vi.restoreAllMocks();
});

it("answers published without a session, and never names who published", async () => {
  const roles = await seedSampleRoles();
  await publish(roles.root);
  const text = await roles.t.query(api.legalTexts.published, {
    kind: "privacyNotice",
  });
  expect(Object.keys(text!).sort()).toEqual(["savedAt", "text", "version"]);
  expect(text).toMatchObject({ version: 1, text: TEXT });
  expect(JSON.stringify(text)).not.toContain(roles.ids.root);
  expect(JSON.stringify(text)).not.toContain(REASON);
});

it("answers null for a text never published", async () => {
  const roles = await seedSampleRoles();
  await publish(roles.root);
  expect(
    await roles.t.query(api.legalTexts.published, { kind: "termsOfUse" }),
  ).toBeNull();
});

it("answers null, and logs only the key and version, for a current text that cannot be read", async () => {
  const roles = await seedSampleRoles();
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  await roles.t.run((ctx) =>
    ctx.db.insert(settingTable("termsOfUse"), {
      version: 1,
      savedAt: 1,
      savedBy: roles.ids.root,
      payload: '{"text-sentinel"',
    }),
  );
  expect(
    await roles.t.query(api.legalTexts.published, { kind: "termsOfUse" }),
  ).toBeNull();
  expect(logged).toHaveBeenCalledWith("Stored setting cannot be read.", {
    key: "termsOfUse",
    version: 1,
  });
  expect(JSON.stringify(logged.mock.calls)).not.toContain("sentinel");
});

it("numbers versions 1, 2, … for each kind and leaves every earlier row as it was", async () => {
  const roles = await seedSampleRoles();
  expect(await publish(roles.root)).toEqual({ version: 1 });
  const [first] = (await stored(roles)).versions;
  expect(
    await publish(roles.root, { text: `${TEXT}\nMore.`, version: 1 }),
  ).toEqual({ version: 2 });
  expect(await publish(roles.root, { kind: "termsOfUse" })).toEqual({
    version: 1,
  });
  const { versions } = await stored(roles);
  expect(versions.map((row) => row.version)).toEqual([1, 2]);
  expect(versions[0]).toEqual(first);
  expect(versions[1]).toMatchObject({
    savedBy: roles.ids.root,
    reason: REASON,
    payload: JSON.stringify({ text: `${TEXT}\nMore.` }),
  });
  expect(
    await roles.t.query(api.legalTexts.published, { kind: "privacyNotice" }),
  ).toMatchObject({ version: 2, text: `${TEXT}\nMore.` });
});

it.each([
  ["a stale version", { version: 0 }, STALE_RECORD_MESSAGE],
  [
    "leftover placeholders",
    { text: "Hi [[contact email]] [[website]]" },
    "Fill in or delete these before publishing: [[contact email]], [[website]].",
  ],
  [
    "unchanged text",
    { text: ` ${TEXT}\n` },
    "Nothing changed since version 1.",
  ],
  ["an empty text", { text: "  " }, "Enter the text before publishing."],
  [
    "an over-long text",
    { text: "x".repeat(40_001) },
    "The text is longer than 40,000 characters.",
  ],
  [
    "a hidden reading-direction character in a link",
    { text: "Write to mailto:dpo@x.example\u202E" },
    "Remove the hidden or control characters on line 1.",
  ],
  [
    "a right-to-left mark, counting lines as typed",
    { text: "\n\nWrite to https://x.example/\u200Fpath" },
    "Remove the hidden or control characters on line 3.",
  ],
  [
    "a zero-width space in the reason",
    { reason: "Fixed\u200B" },
    "Remove the hidden or control characters from what changed.",
  ],
  [
    "40,001 emoji",
    { text: "\u{1F600}".repeat(40_001) },
    "The text is longer than 40,000 characters.",
  ],
  [
    "a missing reason",
    { reason: "" },
    "Say what changed, in up to 500 characters.",
  ],
])("refuses %s and writes nothing", async (_name, change, message) => {
  const roles = await seedSampleRoles();
  await publish(roles.root);
  const before = await stored(roles);
  await expectRefusal(publish(roles.root, { version: 1, ...change }), message);
  expect(await stored(roles)).toEqual(before);
});

it("publishes over a current version that cannot be read", async () => {
  const roles = await seedSampleRoles();
  await roles.t.run((ctx) =>
    ctx.db.insert(settingTable("privacyNotice"), {
      version: 1,
      savedAt: 1,
      savedBy: roles.ids.root,
      payload: JSON.stringify({ body: TEXT }),
    }),
  );
  expect(await publish(roles.root, { version: 1 })).toEqual({ version: 2 });
});

it("refuses everyone but a system administrator", async () => {
  const roles = await seedSampleRoles();
  for (const name of NOT_ADMINS) {
    await expectRefusal(publish(roles[name]), ADMIN_ONLY);
    await expectRefusal(
      roles[name].query(api.legalTexts.versions, { kind: "privacyNotice" }),
      ADMIN_ONLY,
    );
  }
  await expect(publish(roles.t)).rejects.toThrow(NO_SESSION);
  await expect(
    roles.t.query(api.legalTexts.versions, { kind: "privacyNotice" }),
  ).rejects.toThrow(NO_SESSION);
  expect(await stored(roles)).toEqual({ versions: [], audit: [] });
});

it("writes one privacyNotice.published row with the reason, in the transaction that appends the version", async () => {
  const roles = await seedSampleRoles();
  await publish(roles.root);
  await publish(roles.root, { kind: "termsOfUse", text: "Terms." });
  const rows = (await stored(roles)).audit;
  expect(rows).toMatchObject([
    {
      action: "privacyNotice.published",
      entityUuid: "privacy-notice",
      actorId: roles.ids.root,
      reason: REASON,
    },
    { action: "termsOfUse.published", entityUuid: "terms-of-use" },
  ]);
  expect(rows[0].programUuid).toBeUndefined();
  expect(JSON.parse(rows[0].after!)).toEqual({
    version: 1,
    characters: TEXT.length,
    previousVersion: 0,
  });
  expect(rows[0].after).not.toContain("maintenance records");
});

it("publishes the joiners some scripts and emoji need, in the text and the reason", async () => {
  const roles = await seedSampleRoles();
  const text =
    "# Notice\n\n\u0645\u06CC\u200C\u062E\u0648\u0627\u0647\u0645 \u{1F468}\u200D\u{1F4BB}";
  await publish(roles.root, { text, reason: "Persian\u200C and \u200D" });
  const read = await roles.t.query(api.legalTexts.published, {
    kind: "privacyNotice",
  });
  expect(read?.text).toBe(text);
});

it("counts an emoji as one character in the audit row and the list", async () => {
  const roles = await seedSampleRoles();
  await publish(roles.root, { text: "\u{1F600}".repeat(40_000) });
  const [row] = (await stored(roles)).audit;
  expect(JSON.parse(row.after!).characters).toBe(40_000);
  const [listed] = await roles.root.query(api.legalTexts.versions, {
    kind: "privacyNotice",
  });
  expect(listed.characters).toBe(40_000);
});

it("lists versions newest first with who published each and why, and a damaged one as damaged", async () => {
  const roles = await seedSampleRoles();
  await publish(roles.root);
  await roles.t.run((ctx) =>
    ctx.db.insert(settingTable("privacyNotice"), {
      version: 2,
      savedAt: 2,
      savedBy: roles.ids.root,
      reason: "Damaged",
      payload: "{",
    }),
  );
  const versions = await roles.root.query(api.legalTexts.versions, {
    kind: "privacyNotice",
  });
  const rootName = await roles.t.run(
    async (ctx) => (await ctx.db.get(roles.ids.root))!.name,
  );
  expect(versions).toEqual([
    {
      version: 2,
      savedAt: 2,
      savedByName: rootName,
      reason: "Damaged",
      characters: 0,
      damaged: true,
    },
    {
      version: 1,
      savedAt: expect.any(Number),
      savedByName: rootName,
      reason: REASON,
      characters: TEXT.length,
      damaged: false,
    },
  ]);
  expect(
    await roles.root.query(api.legalTexts.versions, { kind: "termsOfUse" }),
  ).toEqual([]);
});

it("names a version saved by no person as the system's", async () => {
  const roles = await seedSampleRoles();
  await roles.t.run((ctx) =>
    ctx.db.insert(settingTable("termsOfUse"), {
      version: 1,
      savedAt: 1,
      savedBy: "system",
      reason: "Seed",
      payload: JSON.stringify({ text: "Terms." }),
    }),
  );
  const [only] = await roles.root.query(api.legalTexts.versions, {
    kind: "termsOfUse",
  });
  expect(only.savedByName).toBe("System");
});
