/**
 * Responsibility: Pins what an earlier backend left on the device: how it is
 *   read, which share each person may see, and the files that save it.
 * Layer: Test. Vitest suite over fake reads; never shipped in the build.
 * Dependencies: src/data/strandedWork.ts, src/data/flightSessionDrafts.ts,
 *   src/domain/model.ts and src/data/logbookPhotos.ts (types).
 */
import { describe, expect, it, vi } from "vitest";
import type { QueuedOperation } from "../domain/model";
import { flightSessionsKey } from "./flightSessionDrafts";
import type { PendingLogbookPhoto } from "./logbookPhotos";
import {
  allStrandedWorkFile,
  ownStrandedWork,
  readStrandedWork,
  strandedWorkFile,
  type StrandedWork,
} from "./strandedWork";

const OLD = "live:https://old.convex.cloud";
const ACTIVE = "live:https://new.convex.cloud";

const entry = (uuid: string, authorId: string) =>
  ({
    namespace: OLD,
    operation: {
      kind: "discrepancy",
      uuid,
      authorId,
      aircraftUuid: "demo-206",
      description: "Oil leak",
    },
    queuedAt: 1,
  }) as QueuedOperation & { namespace: string };

const photo = (key: string, authorId: string) =>
  ({
    namespace: OLD,
    key,
    aircraftUuid: "demo-206",
    linkedKind: "flight",
    linkedUuid: "f1",
    authorId,
    name: "page.jpg",
    type: "image/jpeg",
    size: 3,
    queuedAt: 2,
    blob: new Blob([new Uint8Array([1, 2, 3])]),
  }) as PendingLogbookPhoto & { namespace: string };

const session = (userId: string, text: string) => ({
  namespace: OLD,
  userId,
  programId: "p1",
  text,
});

const work: StrandedWork = {
  entries: [entry("a1", "pilot"), entry("b1", "other")],
  photos: [photo("f1:a", "pilot"), photo("f1:b", "other")],
  flightSessions: [session("pilot", '[{"uuid":"s1"}]'), session("other", "{")],
};

describe("readStrandedWork", () => {
  it("reads the entries, photos and open flights of the namespaces asked for", async () => {
    const readUnsyncedIn = vi.fn(async () => ({
      entries: work.entries,
      photos: work.photos,
    }));
    const stored: Record<string, string> = {
      [flightSessionsKey(OLD, "pilot", "p1")]: '[{"uuid":"s1"}]',
      [flightSessionsKey(ACTIVE, "pilot", "p1")]: '[{"uuid":"s2"}]',
    };
    const keys = Object.keys(stored);
    const storage = {
      length: keys.length,
      key: (index: number) => keys[index] ?? null,
      getItem: (key: string) => stored[key] ?? null,
    };

    const read = await readStrandedWork([OLD], {
      readUnsyncedIn,
      storage: () => storage,
    });

    expect(readUnsyncedIn).toHaveBeenCalledWith([OLD]);
    expect(read).toEqual({
      entries: work.entries,
      photos: work.photos,
      flightSessions: [session("pilot", '[{"uuid":"s1"}]')],
    });
  });
});

describe("ownStrandedWork", () => {
  it("keeps only the person's own entries, photos and open flights", () => {
    expect(ownStrandedWork(work, "pilot")).toEqual({
      entries: [work.entries[0]],
      photos: [work.photos[0]],
      flightSessions: [work.flightSessions[0]],
    });
    expect(ownStrandedWork(work, "nobody")).toEqual({
      entries: [],
      photos: [],
      flightSessions: [],
    });
  });
});

describe("the files that save it", () => {
  it("saves the person's own share, photos as data and flights as stored", async () => {
    const file = await strandedWorkFile(work, "pilot");

    expect(file.name).toBe("earlier-server-entries.json");
    const { photos, ...rest } = JSON.parse(file.text);
    expect(rest).toEqual({
      entries: [work.entries[0]],
      flightSessions: [
        {
          namespace: OLD,
          userId: "pilot",
          programId: "p1",
          sessions: [{ uuid: "s1" }],
        },
      ],
    });
    const { blob, ...meta } = work.photos[0];
    expect(blob.size).toBe(3);
    expect(photos).toEqual([
      { ...meta, dataUrl: "data:image/jpeg;base64,AQID" },
    ]);
  });

  it("saves everyone's share, keeping an unreadable flight list as text", async () => {
    const file = await allStrandedWorkFile(work);

    expect(file.name).toBe("all-earlier-server-entries.json");
    const saved = JSON.parse(file.text);
    expect(saved.entries).toEqual(work.entries);
    expect(saved.photos.map((p: { key: string }) => p.key)).toEqual([
      "f1:a",
      "f1:b",
    ]);
    expect(saved.flightSessions).toEqual([
      {
        namespace: OLD,
        userId: "pilot",
        programId: "p1",
        sessions: [{ uuid: "s1" }],
      },
      { namespace: OLD, userId: "other", programId: "p1", text: "{" },
    ]);
    expect(file.text).toContain('\n  "entries": [\n');
  });
});
