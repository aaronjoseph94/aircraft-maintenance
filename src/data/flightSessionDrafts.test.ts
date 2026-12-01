/**
 * Responsibility: Pins the keys of the open Start-flight sessions, how they
 *   are counted per namespace, and how a namespace's lists are read back.
 * Layer: Test. Vitest suite over a memory storage; never shipped.
 * Dependencies: src/data/flightSessionDrafts.ts.
 */
import { describe, expect, it } from "vitest";
import {
  countOpenFlightSessions,
  flightSessionsKey,
  listFlightSessions,
} from "./flightSessionDrafts";

describe("flightSessionsKey", () => {
  // Devices already hold sessions under these keys.
  it("names the sessions of one pilot in one program and namespace", () => {
    expect(
      flightSessionsKey("live:https://x.convex.cloud", "user-1", "program-1"),
    ).toBe("mr-flight-sessions:live:https://x.convex.cloud:user-1:program-1");
    expect(flightSessionsKey("demo", "demo-pilot", undefined)).toBe(
      "mr-flight-sessions:demo:demo-pilot:undefined",
    );
  });
});

describe("countOpenFlightSessions", () => {
  it("counts each namespace's open sessions, every pilot and program", () => {
    const storage = keyedStorage({
      [flightSessionsKey("live:https://x.convex.cloud", "a", "p1")]: "[{},{}]",
      [flightSessionsKey("live:https://x.convex.cloud", "b", "p2")]: "[{}]",
      [flightSessionsKey("live:http://127.0.0.1:3210", "a", "p1")]: "[{}]",
      [flightSessionsKey("demo", "demo-pilot", undefined)]: "[]",
      "mr-guided:live:https://x.convex.cloud:a": "[{}]",
      "mr-install-config": '{"schemaVersion":1}',
    });

    expect(Object.fromEntries(countOpenFlightSessions(storage))).toEqual({
      "live:https://x.convex.cloud": 3,
      "live:http://127.0.0.1:3210": 1,
      demo: 0,
    });
  });

  // Start flight keeps an unreadable list for someone to recover, so it may
  // hold a preflight.
  it.each(["{", '{"uuid":"a"}'])(
    "counts the unreadable list %s as one open session",
    (text) => {
      const storage = keyedStorage({
        [flightSessionsKey("demo", "demo-pilot", "p1")]: text,
      });

      expect(Object.fromEntries(countOpenFlightSessions(storage))).toEqual({
        demo: 1,
      });
    },
  );
});

describe("listFlightSessions", () => {
  it("lists the namespaces' lists holding a session, each pilot's text as stored", () => {
    const old = "live:https://old.convex.cloud";
    const storage = keyedStorage({
      [flightSessionsKey(old, "a", "p1")]: '[{"uuid":"s1"}]',
      [flightSessionsKey(old, "b", undefined)]: "{",
      [flightSessionsKey(old, "c", "p1")]: "[]",
      [flightSessionsKey("live:https://new.convex.cloud", "a", "p1")]: "[{}]",
      "mr-guided:live:https://old.convex.cloud:a": "[{}]",
    });

    expect(listFlightSessions(storage, [old])).toEqual([
      { namespace: old, userId: "a", programId: "p1", text: '[{"uuid":"s1"}]' },
      { namespace: old, userId: "b", programId: "undefined", text: "{" },
    ]);
  });
});

function keyedStorage(entries: Record<string, string>) {
  const keys = Object.keys(entries);
  return {
    length: keys.length,
    key: (index: number) => keys[index] ?? null,
    getItem: (key: string) => entries[key] ?? null,
  };
}
