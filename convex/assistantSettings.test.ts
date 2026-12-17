/**
 * Responsibility: Pins the Ask AI settings and key functions: that only a
 *   system administrator reaches them, that the administrator check comes
 *   before the key is read, that the key is stored sealed, bound to its
 *   provider and API root, and never appears in a response, a table or the
 *   change log, the stale-form, cap and API-root refusals, and what a member
 *   admission would let through may read (whether Ask AI is on and its
 *   provider, and nothing else), while an owner account, or a member whose
 *   only group is a retired board group, is told it is off.
 * Layer: Test. convex-test suite; never shipped in the build.
 * Dependencies: convex/assistantSettings.ts, convex/assistantStore.ts,
 *   convex/_generated, src/domain (assistantSettings, rejection),
 *   tests/fixtures (assistantWorld, trackingWorld).
 *
 * Every key here is a made-up string, and no test reaches a provider.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { ASSISTANT_SECRET } from "./assistantStore";
import { sealSecret } from "./secrets";
import {
  ASSISTANT_BASE_URL_MESSAGE,
  DEFAULT_ASSISTANT_SETTINGS,
  withProvider,
  type AssistantAvailability,
  type AssistantSettings,
} from "../src/domain/assistantSettings";
import { STALE_RECORD_MESSAGE } from "../src/domain/rejection";
import {
  ADMIN_REFUSAL,
  ASK_KEY,
  SESSION_REFUSAL,
  assistantStatus,
  everyRow,
  saveAssistantKey,
  saveAssistantSettings,
  switchAssistantOn,
} from "../tests/fixtures/assistantWorld";
import {
  restoreWorld,
  seedTrackingWorld,
  type Role,
  type TrackingWorld,
} from "../tests/fixtures/trackingWorld";

const NON_ADMINS: Role[] = [
  "pilot",
  "untracked",
  "owner",
  "retiredBoard",
  "outsider",
];
const ALL_ROLES: Role[] = ["admin", ...NON_ADMINS];
// Admission refuses an aircraft owner and a member whose only group is a
// retired board group whatever they ask (convex/assistantUsage.test.ts pins
// that it agrees), so they are told it is off even when it is on for everyone
// else.
const WHEN_SWITCHED_ON: Record<Role, AssistantAvailability> = {
  admin: { on: true, provider: "anthropic" },
  pilot: { on: true, provider: "anthropic" },
  untracked: { on: true, provider: "anthropic" },
  outsider: { on: true, provider: "anthropic" },
  owner: { on: false },
  retiredBoard: { on: false },
};
const KEY_FORMAT_MESSAGE =
  "Enter the provider's API key: 16 to 512 letters, digits or symbols, without spaces.";
// The longest credential key id, so the longest key seals to the longest value.
const LONGEST_KEY_ID = "k".repeat(16);
const LONGEST_KEY_ENV = btoa(
  String.fromCharCode(...Array.from({ length: 32 }, (_, i) => 255 - i)),
);
const MAX_KEY_LENGTH = 512;
const MAX_SEALED_LENGTH = 745;
const OTHER_ROOT = "https://api.example-llm.com/v1";

let world: TrackingWorld;

beforeEach(async () => {
  world = await seedTrackingWorld();
});
afterEach(restoreWorld);

// The fields a provider change sets; the form keeps its own version.
function providerChange(
  provider: AssistantSettings["provider"],
): Partial<AssistantSettings> {
  const { version: _version, ...fields } = withProvider(
    DEFAULT_ASSISTANT_SETTINGS,
    provider,
  );
  return fields;
}

function otherSettings(baseUrl: string): Partial<AssistantSettings> {
  return {
    ...providerChange("other"),
    baseUrl,
    model: "test-model",
    inputUsdPerMillion: 1,
    outputUsdPerMillion: 1,
  };
}

// A value of the sealed shape (enc:v2:<id>:<iv>:<data>) and an exact length.
function sealedShape(length: number): string {
  const prefix = "enc:v2:k1:AAAAAAAAAAAAAAAA:";
  return prefix + "A".repeat(length - prefix.length);
}

const storedRow = () =>
  world.t.run((ctx) => ctx.db.query("assistantSettings").unique());

describe("who may use the Ask AI settings and key", () => {
  it.each(NON_ADMINS)("refuses %s on every function", async (role) => {
    const caller = world.as(role);
    const sealed = await sealSecret(ASK_KEY, ASSISTANT_SECRET);
    await expect(
      caller.query(api.assistantSettings.status, {}),
    ).rejects.toThrow(ADMIN_REFUSAL);
    await expect(
      caller.mutation(api.assistantSettings.saveSettings, {
        settings: DEFAULT_ASSISTANT_SETTINGS,
      }),
    ).rejects.toThrow(ADMIN_REFUSAL);
    await expect(
      caller.action(api.assistantSettings.replaceKey, {
        key: ASK_KEY,
        version: 0,
      }),
    ).rejects.toThrow(ADMIN_REFUSAL);
    await expect(
      caller.mutation(internal.assistantSettings.commitKey, {
        key: sealed,
        version: 0,
      }),
    ).rejects.toThrow(ADMIN_REFUSAL);
    expect(await storedRow()).toBeNull();
  });

  it("lets a system administrator read, save and replace the key", async () => {
    await switchAssistantOn(world, { monthlyCapUsd: 10 });
    expect(await assistantStatus(world)).toMatchObject({
      settings: { enabled: true, monthlyCapUsd: 10, version: 2 },
      configured: true,
      spentUsd: 0,
    });
  });

  it("refuses a signed-out caller on every function", async () => {
    const sealed = await sealSecret(ASK_KEY, ASSISTANT_SECRET);
    await expectSessionRefused(world.t, sealed);
  });

  it("refuses a disabled account on every function", async () => {
    await world.t.run((ctx) =>
      ctx.db.patch(world.ids.admin.userId, { active: false }),
    );
    await expectSessionRefused(
      world.as("admin"),
      await sealSecret(ASK_KEY, ASSISTANT_SECRET),
    );
  });
});

type Caller = Pick<TrackingWorld["t"], "query" | "mutation" | "action">;

async function expectSessionRefused(caller: Caller, sealed: string) {
  await expect(caller.query(api.assistantSettings.status, {})).rejects.toThrow(
    SESSION_REFUSAL,
  );
  await expect(
    caller.mutation(api.assistantSettings.saveSettings, {
      settings: DEFAULT_ASSISTANT_SETTINGS,
    }),
  ).rejects.toThrow(SESSION_REFUSAL);
  await expect(
    caller.action(api.assistantSettings.replaceKey, {
      key: ASK_KEY,
      version: 0,
    }),
  ).rejects.toThrow(SESSION_REFUSAL);
  await expect(
    caller.mutation(internal.assistantSettings.commitKey, {
      key: sealed,
      version: 0,
    }),
  ).rejects.toThrow(SESSION_REFUSAL);
}

describe("availability, which a member admission would let through may read", () => {
  const ask = (caller: Caller) =>
    caller.query(api.assistantSettings.availability, {});
  const switchOtherOn = async () => {
    await saveAssistantSettings(world, {
      ...otherSettings(OTHER_ROOT),
      enabled: true,
    });
    await saveAssistantKey(world);
  };

  it.each(ALL_ROLES)("tells %s it is off before it is set up", async (role) => {
    const answer = await ask(world.as(role));
    expect(answer).toStrictEqual({ on: false });
    expect(Object.keys(answer)).toEqual(["on"]);
  });

  it.each(ALL_ROLES)(
    "tells %s whether it is on, and the provider only",
    async (role) => {
      await switchAssistantOn(world);
      const answer = await ask(world.as(role));
      expect(answer).toStrictEqual(WHEN_SWITCHED_ON[role]);
      expect(Object.keys(answer).sort()).toEqual(
        Object.keys(WHEN_SWITCHED_ON[role]).sort(),
      );
    },
  );

  it("is on only while it is switched on and a key is saved for it", async () => {
    await saveAssistantSettings(world, { enabled: true });
    expect(await ask(world.as("pilot"))).toStrictEqual({ on: false });
    await saveAssistantKey(world);
    expect(await ask(world.as("pilot"))).toStrictEqual({
      on: true,
      provider: "anthropic",
    });
    await saveAssistantSettings(world, { enabled: false });
    expect(await ask(world.as("pilot"))).toStrictEqual({ on: false });
  });

  it("goes off when the provider or the API address leaves the key behind", async () => {
    await switchAssistantOn(world);
    await saveAssistantSettings(world, {
      ...otherSettings(OTHER_ROOT),
      enabled: true,
    });
    expect(await ask(world.as("pilot"))).toStrictEqual({ on: false });
    await saveAssistantKey(world);
    expect((await ask(world.as("pilot"))).on).toBe(true);
    await saveAssistantSettings(world, {
      baseUrl: "https://llm.example.org/v1",
    });
    expect(await ask(world.as("pilot"))).toStrictEqual({ on: false });
  });

  it("names Other and nothing of where its questions go", async () => {
    await switchOtherOn();
    const answer = await ask(world.as("pilot"));
    expect(answer).toStrictEqual({ on: true, provider: "other" });
    expect(JSON.stringify(answer)).not.toMatch(/example-llm|test-model|https/);
  });

  it("returns nothing of the key, the model, the prices or the spend", async () => {
    await switchAssistantOn(world, { monthlyCapUsd: 12.5 });
    const text = JSON.stringify(await ask(world.as("pilot")));
    expect(text).toBe('{"on":true,"provider":"anthropic"}');
    expect(text).not.toContain(ASK_KEY);
    expect(text).not.toContain("enc:v2");
  });

  it("changes nothing it reads", async () => {
    await switchAssistantOn(world);
    const before = await everyRow(world.t);
    await ask(world.as("pilot"));
    await ask(world.as("admin"));
    expect(await everyRow(world.t)).toBe(before);
  });

  it("refuses a signed-out caller", async () => {
    await expect(ask(world.t)).rejects.toThrow(SESSION_REFUSAL);
  });

  it("refuses a disabled account, and still answers the others", async () => {
    await world.t.run((ctx) =>
      ctx.db.patch(world.ids.pilot.userId, { active: false }),
    );
    await expect(ask(world.as("pilot"))).rejects.toThrow(SESSION_REFUSAL);
    await expect(ask(world.as("owner"))).resolves.toStrictEqual({ on: false });
  });

  it("refuses a caller whose session is gone or has expired", async () => {
    const sessionOf = (role: Role) =>
      world.ids[role].subject.split("|")[1] as Id<"authSessions">;
    await world.t.run(async (ctx) => {
      await ctx.db.delete(sessionOf("pilot"));
      await ctx.db.patch(sessionOf("owner"), { expirationTime: Date.now() });
    });
    await expect(ask(world.as("pilot"))).rejects.toThrow(SESSION_REFUSAL);
    await expect(ask(world.as("owner"))).rejects.toThrow(SESSION_REFUSAL);
  });
});

describe("the key", () => {
  it("is checked for the administrator before it is read or sealed", async () => {
    // A malformed key from a non-administrator gets the permission refusal,
    // so the key format never leaks to someone who may not set one.
    for (const key of ["short", "has spaces in it 0123456789", ""]) {
      await expect(
        world.as("pilot").action(api.assistantSettings.replaceKey, {
          key,
          version: 0,
        }),
      ).rejects.toThrow(ADMIN_REFUSAL);
    }
    await expect(
      world.as("admin").action(api.assistantSettings.replaceKey, {
        key: "short",
        version: 0,
      }),
    ).rejects.toThrow(KEY_FORMAT_MESSAGE);
  });

  it("is stored sealed, never in a response, a table or the change log", async () => {
    await switchAssistantOn(world);
    const row = await storedRow();
    expect(row?.key).toMatch(/^enc:v2:/);
    const response = JSON.stringify(await assistantStatus(world));
    expect(response).not.toContain(ASK_KEY);
    expect(response).not.toContain("enc:v2");
    const everything = await everyRow(world.t);
    expect(everything).not.toContain(ASK_KEY);
    const audit = await world.t.run((ctx) => ctx.db.query("audit").collect());
    expect(JSON.stringify(audit)).not.toContain("enc:v2");
    expect(JSON.stringify(audit)).not.toContain(ASK_KEY);
  });

  it("is bound to the provider and API root it was saved for", async () => {
    await switchAssistantOn(world);
    expect(await storedRow()).toMatchObject({
      keyProvider: "anthropic",
      keyBaseUrl: "https://api.anthropic.com",
    });
  });

  it("stops being used once the provider changes, and again once the API root does", async () => {
    await switchAssistantOn(world);
    expect((await assistantStatus(world)).configured).toBe(true);
    await saveAssistantSettings(world, otherSettings(OTHER_ROOT));
    expect((await assistantStatus(world)).configured).toBe(false);
    await saveAssistantKey(world);
    expect((await assistantStatus(world)).configured).toBe(true);
    await saveAssistantSettings(world, {
      baseUrl: "https://llm.example.org/v1",
    });
    expect((await assistantStatus(world)).configured).toBe(false);
  });

  it("works again when the provider it was saved for is chosen again", async () => {
    // Characterizes current behaviour: the key stays on the row, bound to
    // anthropic's root, so returning to it needs no new key.
    await switchAssistantOn(world);
    await saveAssistantSettings(world, otherSettings(OTHER_ROOT));
    expect((await assistantStatus(world)).configured).toBe(false);
    await saveAssistantSettings(world, providerChange("anthropic"));
    expect((await assistantStatus(world)).configured).toBe(true);
  });

  it("seals the longest key to the longest value the commit accepts", async () => {
    vi.stubEnv(
      "CREDENTIALS_ENCRYPTION_KEYS",
      `${LONGEST_KEY_ID}=${LONGEST_KEY_ENV}`,
    );
    vi.stubEnv("CREDENTIALS_ENCRYPTION_KEY_ID", LONGEST_KEY_ID);
    const longestKey = "k".repeat(MAX_KEY_LENGTH);
    expect(await sealSecret(longestKey, ASSISTANT_SECRET)).toHaveLength(
      MAX_SEALED_LENGTH,
    );
    await saveAssistantKey(world, longestKey);
    expect((await storedRow())?.key).toHaveLength(MAX_SEALED_LENGTH);
    await expect(
      world.as("admin").action(api.assistantSettings.replaceKey, {
        key: "k".repeat(MAX_KEY_LENGTH + 1),
        version: 1,
      }),
    ).rejects.toThrow(KEY_FORMAT_MESSAGE);
  });

  it("is refused by the commit unless sealed and at most 745 characters", async () => {
    const commit = (key: string) =>
      world
        .as("admin")
        .mutation(internal.assistantSettings.commitKey, { key, version: 0 });
    await expect(commit(ASK_KEY)).rejects.toThrow();
    await expect(commit(sealedShape(MAX_SEALED_LENGTH + 1))).rejects.toThrow();
    expect(await storedRow()).toBeNull();
    await commit(sealedShape(MAX_SEALED_LENGTH));
    expect((await storedRow())?.key).toHaveLength(MAX_SEALED_LENGTH);
  });

  it("is audited without the key or its sealed value", async () => {
    await switchAssistantOn(world);
    const rows = await world.t.run((ctx) => ctx.db.query("audit").collect());
    expect(rows.map((r) => r.action)).toEqual([
      "assistant.settings.updated",
      "assistant.key.updated",
    ]);
    expect(JSON.parse(rows[1].after!)).toEqual({
      provider: "anthropic",
      version: 2,
    });
    expect(rows[1].before).toBeUndefined();
  });
});

describe("the settings", () => {
  it("are audited with every field before and after, and no key", async () => {
    await saveAssistantSettings(world, { enabled: true, monthlyCapUsd: 12.5 });
    const [row] = await world.t.run((ctx) => ctx.db.query("audit").collect());
    expect(row.action).toBe("assistant.settings.updated");
    const { version: _version, ...fields } = DEFAULT_ASSISTANT_SETTINGS;
    expect(JSON.parse(row.before!)).toEqual(fields);
    expect(JSON.parse(row.after!)).toEqual({
      ...fields,
      enabled: true,
      monthlyCapUsd: 12.5,
    });
  });

  it("refuse a cap above $200 and take $200", async () => {
    await expect(
      saveAssistantSettings(world, { monthlyCapUsd: 200.01 }),
    ).rejects.toThrow("Enter a monthly cap from $0 to $200.");
    await saveAssistantSettings(world, { monthlyCapUsd: 200 });
    expect((await assistantStatus(world)).settings).toMatchObject({
      monthlyCapUsd: 200,
      version: 1,
    });
  });

  it("refuse a stale form, for the settings and for the key", async () => {
    await saveAssistantSettings(world);
    await expect(
      world.as("admin").mutation(api.assistantSettings.saveSettings, {
        settings: DEFAULT_ASSISTANT_SETTINGS,
      }),
    ).rejects.toThrow(STALE_RECORD_MESSAGE);
    await expect(
      world.as("admin").action(api.assistantSettings.replaceKey, {
        key: ASK_KEY,
        version: 0,
      }),
    ).rejects.toThrow(STALE_RECORD_MESSAGE);
  });

  it("take an API address for Other that is a public https root", async () => {
    await saveAssistantSettings(world, otherSettings(OTHER_ROOT));
    expect((await assistantStatus(world)).settings.baseUrl).toBe(OTHER_ROOT);
  });

  it.each([
    "http://api.example-llm.com/v1",
    "https://10.0.0.5/v1",
    "https://169.254.169.254/",
    "https://[::1]/",
    "https://localhost/",
    "https://box.local/",
    "https://svc.internal/",
    "https://api.example-llm.com:8443/v1",
    "https://api.example-llm.com/v1?x=1",
    "https://api.example-llm.com/v1#f",
    "https://user:pw@api.example-llm.com/v1",
    "https://intranet/",
  ])("refuse %s as the API address for Other", async (root) => {
    await expect(
      saveAssistantSettings(world, otherSettings(root)),
    ).rejects.toThrow(ASSISTANT_BASE_URL_MESSAGE);
    expect(await storedRow()).toBeNull();
  });
});
