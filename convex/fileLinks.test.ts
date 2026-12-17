/**
 * Responsibility: Pins short-lived file links: issued for exactly the aircraft
 *   documents each reader's snapshot lists, refused without a session or in
 *   another program, and served, whole or by byte range, only while signed,
 *   unexpired and unaltered.
 * Layer: Test. convex-test suite; never shipped in the build.
 * Dependencies: convex/fileLinks, convex/fileTokens, convex/operations
 *   (snapshot), convex/schema, convex/_generated, src/domain/fileLinks,
 *   src/data/demo (fixture).
 */
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import schema from "./schema";
import { FILE_LINKS } from "../tests/fixtures/fileLinks";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { demoSnapshot } from "../src/data/demo";
import { issueFileLink } from "./fileTokens";
import { FILE_LINK_TTL_MS, MAX_FILE_LINKS } from "../src/domain/fileLinks";

const modules = import.meta.glob([
  "./**/*.ts",
  "./_generated/*.js",
  "!./**/*.test.ts",
  "!./**/*.d.ts",
]);
const K1 = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=";
const K2 = "ICEiIyQlJicoKSorLC0uLzAxMjM0NTY3ODk6Ozw9Pj8=";
const SITE = "https://test.convex.site";
const PROGRAM = "demo-program";
const DAY_MS = 86_400_000;
const EXPIRED = "This link has expired. Open the file again from the app.";
const OWNED = demoSnapshot().aircraft[0].uuid;
const OTHER = demoSnapshot().aircraft[1].uuid;
type Role = "reader" | "owner" | "board" | "nobody" | "admin";
const WRONG_PROGRAM =
  "Flight Program changed. Reopen the form in the correct program.";
const links = FILE_LINKS;

beforeEach(() => {
  vi.stubEnv("CREDENTIALS_ENCRYPTION_KEY", K1);
  vi.stubEnv("CONVEX_SITE_URL", SITE);
});
afterEach(() => {
  vi.unstubAllEnvs();
});

/**
 * The demo program and a foreign one, with Form 337 copies (current and
 * archived) and a logbook photo on {@link OWNED}, a copy on {@link OTHER} and
 * one on the foreign aircraft; a reader of OWNED, its owner, a board member
 * and a system administrator.
 */
async function fixture() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const demo = demoSnapshot();
    await ctx.db.insert("programs", demo.programs![0]);
    await ctx.db.insert("programs", {
      ...demo.programs![0],
      uuid: "foreign",
      name: "Foreign",
    });
    for (const a of demo.aircraft.slice(0, 2))
      await ctx.db.insert("aircraft", a);
    await ctx.db.insert("aircraft", {
      ...demo.aircraft[0],
      uuid: "foreign-aircraft",
      programUuid: "foreign",
    });
    const file = async (
      aircraftUuid: string,
      category: "form-337" | "logbook-page",
      name: string,
      archivedAt?: number,
    ) =>
      ctx.db.insert("aircraftFiles", {
        aircraftUuid,
        category,
        storageId: await ctx.storage.store(
          new Blob([name], { type: "application/pdf" }),
        ),
        name,
        type: "application/pdf",
        size: name.length,
        uploadedAt: 1,
        ...(category === "logbook-page"
          ? { linkedKind: "flight" as const, linkedUuid: "flight-1" }
          : {}),
        ...(archivedAt ? { archivedAt, archiveReason: "Superseded" } : {}),
      });
    const files = {
      current: await file(OWNED, "form-337", "337 alteration.pdf"),
      archived: await file(OWNED, "form-337", "old-337.pdf", 2),
      photo: await file(OWNED, "logbook-page", "line.pdf"),
      other: await file(OTHER, "form-337", "other-337.pdf"),
      foreign: await file("foreign-aircraft", "form-337", "foreign-337.pdf"),
    };
    const user = async (
      group: { owner?: boolean; board?: boolean; aircraftIds: string[] } | null,
      isAdmin = false,
    ) => {
      const groupId =
        group &&
        (await ctx.db.insert("groups", {
          programUuid: PROGRAM,
          name: JSON.stringify(group),
          permissions: ["read"],
          ...group,
        }));
      const id = await ctx.db.insert("users", {
        name: "Member",
        active: true,
        isAdmin,
        activeProgramUuid: PROGRAM,
        groupIds: groupId && !isAdmin ? [groupId] : [],
      });
      const session = await ctx.db.insert("authSessions", {
        userId: id,
        expirationTime: Date.now() + DAY_MS,
      });
      return `${id}|${session}`;
    };
    const subjects: Record<Role, string> = {
      reader: await user({ aircraftIds: [OWNED] }),
      owner: await user({ owner: true, aircraftIds: [OWNED] }),
      board: await user({ board: true, aircraftIds: [] }),
      nobody: await user(null),
      admin: await user({ aircraftIds: [] }, true),
    };
    return { files, subjects };
  });
  await t.mutation(internal.memberships.backfill, {});
  const as = (role: Role) => t.withIdentity({ subject: ids.subjects[role] });
  return { t, files: ids.files, as };
}

const refs = (ids: string[]) =>
  ids.map((id) => ({ kind: "aircraftFile" as const, id }));

describe("issuing links", () => {
  it("issues a link for exactly the files each reader's snapshot lists", async () => {
    const { files, as } = await fixture();
    const all = Object.values(files);
    const expected: Record<
      Exclude<Role, "board" | "nobody">,
      Id<"aircraftFiles">[]
    > = {
      reader: [files.current, files.archived, files.photo],
      owner: [files.current],
      admin: [files.current, files.archived, files.photo, files.other],
    };
    for (const role of Object.keys(expected) as (keyof typeof expected)[]) {
      const snapshot = await as(role).query(api.operations.snapshot, {});
      const listed = (snapshot?.aircraftFiles ?? []).map((f) => f.uuid);
      expect(listed.sort(), role).toEqual([...expected[role]].sort());
      const issued = await as(role).mutation(links, {
        programUuid: PROGRAM,
        files: refs(all),
      });
      const opened = all.filter((_, i) => issued[i] !== null);
      expect(opened.sort(), role).toEqual([...expected[role]].sort());
    }
  });

  it("gives each link a five-minute lifetime on the deployment's site", async () => {
    const { files, as } = await fixture();
    const before = Date.now();
    const [link] = await as("reader").mutation(links, {
      programUuid: PROGRAM,
      files: refs([files.current]),
    });
    expect(FILE_LINK_TTL_MS).toBe(5 * 60 * 1000);
    expect(link!.expiresAt).toBeGreaterThanOrEqual(before + FILE_LINK_TTL_MS);
    expect(link!.expiresAt).toBeLessThanOrEqual(Date.now() + FILE_LINK_TTL_MS);
    expect(link!.url).toMatch(
      /^https:\/\/test\.convex\.site\/files\/v1\/v1\.k1\.[\w-]+\.[\w-]+$/,
    );
  });

  it("refuses a retired board group's only member as it refuses a member with no group", async () => {
    const { files, as } = await fixture();
    for (const role of ["board", "nobody"] as const) {
      const view = await as(role).query(api.operations.snapshot, {});
      expect(view?.aircraftFiles ?? [], role).toEqual([]);
      await expect(
        as(role).mutation(links, {
          programUuid: PROGRAM,
          files: refs([files.current]),
        }),
        role,
      ).rejects.toThrow(WRONG_PROGRAM);
    }
  });

  it("refuses callers without a session, in another program, or asking for too many", async () => {
    const { t, files, as } = await fixture();
    const args = { programUuid: PROGRAM, files: refs([files.current]) };
    await expect(t.mutation(links, args)).rejects.toThrow(
      "An active account and session are required.",
    );
    await expect(
      as("reader").mutation(links, {
        ...args,
        programUuid: "foreign",
      }),
    ).rejects.toThrow(
      "Flight Program changed. Reopen the form in the correct program.",
    );
    await expect(
      as("reader").mutation(links, {
        ...args,
        files: refs(Array(MAX_FILE_LINKS + 1).fill(files.current)),
      }),
    ).rejects.toThrow(`Ask for at most ${MAX_FILE_LINKS} files at a time.`);
    const [missing] = await as("reader").mutation(links, {
      ...args,
      files: refs(["not-an-id"]),
    });
    expect(missing).toBeNull();
  });
});

describe("serving a link", () => {
  it("streams the file inline, uncached, to any origin", async () => {
    const { t, files, as } = await fixture();
    const [link] = await as("reader").mutation(links, {
      programUuid: PROGRAM,
      files: refs([files.current]),
    });
    const response = await t.fetch(path(link!.url), { method: "GET" });
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("337 alteration.pdf");
    expect(Object.fromEntries(response.headers)).toMatchObject({
      "content-type": "application/pdf",
      "content-disposition": "inline; filename*=UTF-8''337%20alteration.pdf",
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
      "access-control-allow-origin": "*",
    });
  });

  it("sends a type that could run as a page as a download", async () => {
    const { t, files } = await fixture();
    const storageId = await t.run(async (ctx) => {
      const row = await ctx.db.get(files.current);
      return row!.storageId;
    });
    const link = await issueFileLink(
      { storageId, type: "text/html", name: "it's (bad).html" },
      Date.now(),
    );
    const response = await t.fetch(path(link.url), { method: "GET" });
    expect(response.headers.get("content-disposition")).toBe(
      "attachment; filename*=UTF-8''it%27s%20%28bad%29.html",
    );
  });

  it("refuses an expired, altered or foreign-key link, and a deleted file", async () => {
    const { t, files, as } = await fixture();
    const storageId = await t.run(
      async (ctx) => (await ctx.db.get(files.current))!.storageId,
    );
    const file = { storageId, type: "application/pdf", name: "a.pdf" };
    const now = Date.now();
    const expired = await issueFileLink(file, now - FILE_LINK_TTL_MS - 1);
    const valid = await issueFileLink(file, now);
    const [, , payload, signature] = path(valid.url)
      .split("/")
      .at(-1)!
      .split(".");
    const altered = path(valid.url).replace(payload, payload.slice(1));
    vi.stubEnv("CREDENTIALS_ENCRYPTION_KEY", K2);
    const foreign = await issueFileLink(file, now);
    vi.stubEnv("CREDENTIALS_ENCRYPTION_KEY", K1);
    for (const url of [
      path(expired.url),
      altered,
      path(foreign.url),
      `/files/v1/v2.k1.${payload}.${signature}`,
      `/files/v1/v1.k9.${payload}.${signature}`,
      "/files/v1/garbage",
    ]) {
      const response = await t.fetch(url, { method: "GET" });
      expect(response.status, url).toBe(403);
      expect(await response.text()).toBe(EXPIRED);
    }
    await t.run((ctx) => ctx.storage.delete(storageId));
    expect((await t.fetch(path(valid.url), { method: "GET" })).status).toBe(
      404,
    );
    const [gone] = await as("reader").mutation(links, {
      programUuid: PROGRAM,
      files: refs([files.current]),
    });
    expect(gone).toBeNull();
  });
});

describe("serving a link in parts", () => {
  const CONTENT = "337 alteration.pdf";
  const MIB = 1024 * 1024;
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function issued() {
    const { t, files, as } = await fixture();
    const [link] = await as("reader").mutation(links, {
      programUuid: PROGRAM,
      files: refs([files.current]),
    });
    return { t, files, url: path(link!.url) };
  }

  const ranged = (range: string) => ({
    method: "GET",
    headers: { Range: range },
  });

  it("serves one range from storage, readable by the page", async () => {
    const { t, url } = await issued();
    const asked = stubStorage(CONTENT);
    const response = await t.fetch(url, ranged("bytes=4-13"));
    expect(response.status).toBe(206);
    expect(await response.text()).toBe("alteration");
    expect(asked).toEqual(["bytes=4-13"]);
    expect(Object.fromEntries(response.headers)).toMatchObject({
      "content-range": `bytes 4-13/${CONTENT.length}`,
      "content-length": "10",
      "content-type": "application/pdf",
      "cache-control": "private, no-store",
      "accept-ranges": "bytes",
      "access-control-allow-origin": "*",
      "access-control-expose-headers": "Content-Range",
    });
  });

  it("serves a suffix range, and a range clamped to the file's end", async () => {
    const { t, url } = await issued();
    const asked = stubStorage(CONTENT);
    expect(await (await t.fetch(url, ranged("bytes=-3"))).text()).toBe("pdf");
    expect(await (await t.fetch(url, ranged("bytes=14-999"))).text()).toBe(
      ".pdf",
    );
    expect(asked).toEqual([
      `bytes=${CONTENT.length - 3}-${CONTENT.length - 1}`,
      `bytes=14-${CONTENT.length - 1}`,
    ]);
  });

  it("refuses a range past the end or an empty suffix with 416", async () => {
    const { t, url } = await issued();
    const asked = stubStorage(CONTENT);
    for (const range of [`bytes=${CONTENT.length}-`, "bytes=-0"]) {
      const response = await t.fetch(url, ranged(range));
      expect(response.status, range).toBe(416);
      expect(response.headers.get("content-range")).toBe(
        `bytes */${CONTENT.length}`,
      );
      expect(response.headers.get("access-control-allow-origin")).toBe("*");
    }
    expect(asked).toEqual([]);
  });

  it("serves several ranges or a malformed one as the whole file", async () => {
    const { t, url } = await issued();
    const asked = stubStorage(CONTENT);
    for (const range of ["bytes=0-1,4-5", "bytes=5-1", "bytes=x-y"]) {
      const response = await t.fetch(url, ranged(range));
      expect(response.status, range).toBe(200);
      expect(await response.text()).toBe(CONTENT);
    }
    expect(asked).toEqual([]);
  });

  it("checks the link before the range: an expired or altered one gets 403", async () => {
    const { t, files, url } = await issued();
    const asked = stubStorage(CONTENT);
    const storageId = await t.run(
      async (ctx) => (await ctx.db.get(files.foreign))!.storageId,
    );
    const file = { storageId, type: "application/pdf", name: "a.pdf" };
    const expired = await issueFileLink(
      { ...file, size: CONTENT.length },
      Date.now() - FILE_LINK_TTL_MS - 1,
    );
    // The reader's own link, re-pointed at another program's file.
    const [version, keyId, , signature] = url.split("/").at(-1)!.split(".");
    const swapped = toBase64Url({
      s: storageId,
      e: Date.now() + FILE_LINK_TTL_MS,
      t: "application/pdf",
      n: "foreign-337.pdf",
      z: CONTENT.length,
    });
    for (const forged of [
      path(expired.url),
      `/files/v1/${version}.${keyId}.${swapped}.${signature}`,
    ]) {
      const response = await t.fetch(forged, ranged("bytes=0-3"));
      expect(response.status, forged).toBe(403);
      expect(await response.text()).toBe(EXPIRED);
    }
    expect(asked).toEqual([]);
  });

  it("refuses storage that answers anything but exactly the range", async () => {
    const { t, url } = await issued();
    const size = CONTENT.length;
    const answers: [string, number, string | null][] = [
      ["ignores the range", 200, null],
      ["whole, with a Content-Range", 200, `bytes 0-3/${size}`],
      ["another start", 206, `bytes 1-3/${size}`],
      ["another end", 206, `bytes 0-2/${size}`],
      ["another file size", 206, "bytes 0-3/999"],
    ];
    for (const [label, status, contentRange] of answers) {
      const headers: Record<string, string> = contentRange
        ? { "Content-Range": contentRange }
        : {};
      vi.stubGlobal(
        "fetch",
        async () => new Response("337 ", { status, headers }),
      );
      const response = await t.fetch(url, ranged("bytes=0-3"));
      expect(response.status, label).toBe(502);
      expect(await response.text()).toBe(
        "This file could not be read. Try again.",
      );
    }
  });

  it("logs a failed storage read without its address", async () => {
    const { t, url } = await issued();
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("fetch", async (storageUrl: string) => {
      throw new TypeError(`fetch failed: ${storageUrl}`);
    });
    const response = await t.fetch(url, ranged("bytes=0-3"));
    expect(response.status).toBe(502);
    expect(logged).toHaveBeenCalledOnce();
    const printed = logged.mock.calls
      .flat()
      .map((arg) => (arg instanceof Error ? arg.message : JSON.stringify(arg)));
    expect(printed).toEqual([
      JSON.stringify("File link: storage range read failed"),
      JSON.stringify({ start: 0, end: 3 }),
      JSON.stringify("TypeError"),
    ]);
  });

  it("sends at most 100 MiB a response, and never a larger file whole", async () => {
    const { t } = await fixture();
    const size = 100 * MIB + 1;
    const storageId = await t.run((ctx) =>
      ctx.storage.store(new Blob([new Uint8Array(size)])),
    );
    const file = { storageId, type: "application/pdf", name: "big.pdf", size };
    const link = await issueFileLink(file, Date.now());
    const asked = stubStorage("x".repeat(size));
    const part = await t.fetch(path(link.url), ranged("bytes=0-"));
    expect(part.status).toBe(206);
    expect(part.headers.get("content-range")).toBe(
      `bytes 0-${100 * MIB - 1}/${size}`,
    );
    expect(asked).toEqual([`bytes=0-${100 * MIB - 1}`]);
    const whole = await t.fetch(path(link.url), { method: "GET" });
    expect(whole.status).toBe(413);
    expect(whole.headers.get("access-control-allow-origin")).toBe("*");
    expect(await whole.text()).toBe(
      "This file is too large to send whole; the app downloads it in parts.",
    );
    const unsized = await issueFileLink(
      { storageId, type: "application/pdf", name: "big.pdf" },
      Date.now(),
    );
    expect((await t.fetch(path(unsized.url), { method: "GET" })).status).toBe(
      413,
    );
  });

  it("refuses a whole file by its signed size, before reading it", async () => {
    const { t, files } = await fixture();
    const storageId = await t.run(
      async (ctx) => (await ctx.db.get(files.current))!.storageId,
    );
    // The stored file is small; only the signed size says it is too large.
    const link = await issueFileLink(
      {
        storageId,
        type: "application/pdf",
        name: "a.pdf",
        size: 100 * MIB + 1,
      },
      Date.now(),
    );
    const whole = await t.fetch(path(link.url), { method: "GET" });
    expect(whole.status).toBe(413);
  });

  it("serves a link signed without a size whole, ignoring its range", async () => {
    const { t, files } = await fixture();
    const storageId = await t.run(
      async (ctx) => (await ctx.db.get(files.current))!.storageId,
    );
    const link = await issueFileLink(
      { storageId, type: "application/pdf", name: "a.pdf" },
      Date.now(),
    );
    const response = await t.fetch(path(link.url), ranged("bytes=0-3"));
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(CONTENT);
  });
});

describe("ranged requests from another origin", () => {
  it("allows a Range header in the preflight, and serves nothing", async () => {
    const { t } = await fixture();
    const response = await t.fetch("/files/v1/any", { method: "OPTIONS" });
    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");
    expect(Object.fromEntries(response.headers)).toMatchObject({
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "GET",
      "access-control-allow-headers": "Range",
    });
  });
});

// Answers the HTTP action's ranged reads of a storage URL from `content`, as
// Convex storage does, and records each Range asked for.
function stubStorage(content: string) {
  const asked: string[] = [];
  vi.stubGlobal("fetch", async (_url: string, init?: RequestInit) => {
    const range = new Headers(init?.headers).get("Range") ?? "";
    asked.push(range);
    const [start, end] = range.slice("bytes=".length).split("-").map(Number);
    return new Response(content.slice(start, end + 1), {
      status: 206,
      headers: { "Content-Range": `bytes ${start}-${end}/${content.length}` },
    });
  });
  return asked;
}

function toBase64Url(value: object) {
  return btoa(JSON.stringify(value))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function path(url: string) {
  return new URL(url).pathname;
}
