/**
 * Responsibility: Pins the MCP endpoint's transport and its gate: which
 *   requests are refused before a token is read, which tokens are admitted,
 *   the switch, the per-token allowances, that every answer is uncacheable
 *   and cross-origin closed, and that no refusal carries a secret, a path or
 *   a person's details.
 * Layer: Test. convex-test suite posting to /mcp; never shipped in the build.
 * Dependencies: vitest, convex/_generated, convex/mcp, convex/mcpTokens,
 *   src/domain/mcpTokens, tests/fixtures (mcpWorld, toolWorld,
 *   trackingWorld).
 *
 * No test makes a network call: convex-test routes the request in process.
 * What the tools return for each role is pinned in mcpTools.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import {
  BodyReadTimeout,
  MAX_MCP_BODY_BYTES,
  MCP_BODY_READ_TIMEOUT_MS,
  readBoundedBody,
} from "./mcp";
import {
  MCP_RATE_LIMITED,
  MCP_REQUESTS_PER_DAY,
  MCP_REQUESTS_PER_MINUTE,
} from "./mcpTokens";
import { DAY, MINUTE } from "./rateLimits";
import { MCP_OFF_MESSAGE } from "../src/domain/mcpTokens";
import {
  SITE_URL,
  allowMcp,
  callMcp,
  createToken,
  seedMcpWorld,
  setMcpSwitch,
  sha256Hex,
  syntheticToken,
  type McpAnswer,
} from "../tests/fixtures/mcpWorld";
import type { ToolWorld } from "../tests/fixtures/toolWorld";
import { restoreWorld } from "../tests/fixtures/trackingWorld";

// Makes answerMcp throw while `failing.message` is set, as a defect in it
// would; every other test reaches the real one.
const failing = vi.hoisted(() => ({ message: "" }));
vi.mock("./mcpProtocol", async (importOriginal) => {
  const real = await importOriginal<typeof import("./mcpProtocol")>();
  return {
    ...real,
    answerMcp: (...args: Parameters<typeof real.answerMcp>) => {
      if (failing.message) throw new Error(failing.message);
      return real.answerMcp(...args);
    },
  };
});

const REALM = 'Bearer realm="mcp"';
const REALM_INVALID = 'Bearer realm="mcp", error="invalid_token"';
const INVALID_REQUEST = -32600;
const INTERNAL_ERROR = -32603;
const SECOND = 1000;
const PING = { jsonrpc: "2.0", id: 1, method: "ping" };

let world: ToolWorld;

beforeEach(async () => {
  world = await seedMcpWorld();
  // Windows are aligned to the epoch: sit well inside a minute so the pinned
  // clock cannot roll one over mid-test.
  vi.setSystemTime(Math.floor(Date.now() / MINUTE) * MINUTE + 10 * SECOND);
  await allowMcp(world);
});
afterEach(() => {
  failing.message = "";
  restoreWorld();
});

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
const tokenFor = async (role: "pilot" | "untracked" = "pilot") =>
  (await createToken(world, role)).token;
const errorOf = (answer: McpAnswer) =>
  (answer.json as { error: { code: number; message: string } }).error;
const padded = (bytes: number) =>
  JSON.stringify(PING) + " ".repeat(bytes - JSON.stringify(PING).length);

describe("the endpoint's methods", () => {
  it("answers a POST with a valid token", async () => {
    const answer = await callMcp(world, PING, await tokenFor());
    expect(answer.status).toBe(200);
    expect(answer.json).toEqual({ jsonrpc: "2.0", id: 1, result: {} });
    expect(answer.headers.get("Content-Type")).toBe("application/json");
  });

  it("refuses GET and DELETE with 405 and Allow: POST, token or none", async () => {
    const token = await tokenFor();
    for (const method of ["GET", "DELETE"]) {
      const withAndWithout: Record<string, string>[] = [
        {},
        { Authorization: `Bearer ${token}` },
      ];
      for (const headers of withAndWithout) {
        const response = await world.t.fetch("/mcp", { method, headers });
        expect(response.status).toBe(405);
        expect(response.headers.get("Allow")).toBe("POST");
        expect(await response.json()).toEqual({
          jsonrpc: "2.0",
          error: { code: INVALID_REQUEST, message: "Use POST." },
        });
      }
    }
  });

  it("has no OPTIONS route, so no preflight is ever answered", async () => {
    const response = await world.t.fetch("/mcp", { method: "OPTIONS" });
    expect(response.status).toBe(404);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });
});

describe("the transport, before any token is read", () => {
  it.each([
    ["an Origin header", { Origin: "https://example-test.test" }, 403],
    ["an https Origin", { Origin: "https://example.com" }, 403],
    ["an Origin of null, as a sandboxed page sends", { Origin: "null" }, 403],
    ["an Origin header with no value", { Origin: "" }, 403],
    ["a Content-Type that is not JSON", { "Content-Type": "text/plain" }, 415],
    ["no Content-Type", { "Content-Type": "" }, 415],
    ["an Accept without JSON", { Accept: "text/event-stream" }, 406],
    ["an Accept for HTML", { Accept: "text/html" }, 406],
  ])("refuses %s, with a token or without", async (_label, headers, status) => {
    const token = await tokenFor();
    for (const bearer of [token, undefined]) {
      const answer = await callMcp(world, PING, bearer, headers);
      expect(answer.status).toBe(status);
      expect(errorOf(answer).code).toBe(INVALID_REQUEST);
    }
  });

  it.each([
    "application/jsonp",
    "application/json-seq",
    "application/jsonx; charset=utf-8",
    "text/application/json",
    "application/",
    "json",
  ])(
    "refuses the Content-Type %s, which only starts like JSON",
    async (type) => {
      const token = await tokenFor();
      for (const bearer of [token, undefined]) {
        const answer = await callMcp(world, PING, bearer, {
          "Content-Type": type,
        });
        expect(answer.status, type).toBe(415);
        expect(errorOf(answer).message).toBe(
          "Content-Type must be application/json.",
        );
      }
    },
  );

  it("refuses an Origin that names this deployment itself", async () => {
    const answer = await callMcp(world, PING, await tokenFor(), {
      Origin: SITE_URL,
    });
    expect(answer.status).toBe(403);
    expect(errorOf(answer).message).toBe("Origin not allowed.");
  });

  it.each([
    "application/json",
    "Application/JSON; charset=utf-8",
    "application/json;charset=utf-8",
    "application/json ; charset=utf-8",
  ])("takes the Content-Type %s", async (type) => {
    const answer = await callMcp(world, PING, await tokenFor(), {
      "Content-Type": type,
    });
    expect(answer.status).toBe(200);
  });

  it.each([
    "application/json",
    "application/json, text/event-stream",
    "application/*",
    "*/*",
  ])("takes the Accept %s, and a request with none", async (accept) => {
    const token = await tokenFor();
    expect((await callMcp(world, PING, token, { Accept: accept })).status).toBe(
      200,
    );
  });
});

describe("the size of the body", () => {
  // The numbers are written out so a change to the constant is a change here.
  it("takes 65,536 bytes and refuses 65,537 with 413", async () => {
    expect(MAX_MCP_BODY_BYTES).toBe(65_536);
    const token = await tokenFor();
    const atLimit = await callMcp(world, padded(65_536), token);
    expect(atLimit.status).toBe(200);
    const over = await callMcp(world, padded(65_537), token);
    expect(over.status).toBe(413);
    expect(errorOf(over).message).toBe("Request body too large.");
  });

  it("counts bytes, not characters", async () => {
    const token = await tokenFor();
    const filler = "é".repeat(MAX_MCP_BODY_BYTES / 2);
    const text = `{"jsonrpc":"2.0","id":1,"method":"ping","params":{"x":"${filler}"}}`;
    expect(text.length).toBeLessThan(MAX_MCP_BODY_BYTES + 100);
    expect(new TextEncoder().encode(text).length).toBeGreaterThan(
      MAX_MCP_BODY_BYTES,
    );
    expect((await callMcp(world, text, token)).status).toBe(413);
  });

  it("counts the bytes read when the Content-Length says less", async () => {
    const token = await tokenFor();
    const lying = { "Content-Length": "10" };
    const answer = await callMcp(
      world,
      padded(MAX_MCP_BODY_BYTES + 1),
      token,
      lying,
    );
    expect(answer.status).toBe(413);
  });

  it("refuses a Content-Length past the limit without reading further", async () => {
    const answer = await callMcp(world, PING, await tokenFor(), {
      "Content-Length": String(MAX_MCP_BODY_BYTES + 1),
    });
    expect(answer.status).toBe(413);
  });

  // Characterizes current behaviour: the token's shape is read first, so a
  // request that sent none is not made to upload a body to be told so.
  it("answers a request without a token 401, however large its body", async () => {
    const answer = await callMcp(world, padded(MAX_MCP_BODY_BYTES + 1));
    expect(answer.status).toBe(401);
  });

  it("measures the body before the switch is read", async () => {
    const token = await tokenFor();
    await setMcpSwitch(world, false);
    const answer = await callMcp(world, padded(MAX_MCP_BODY_BYTES + 1), token);
    expect(answer.status).toBe(413);
  });
});

describe("reading the body", () => {
  const CHUNK = 16_384;
  const post = (body: ReadableStream<Uint8Array> | null) =>
    new Request("https://some.convex.site/mcp", {
      method: "POST",
      body,
      // A streamed request body must say it is sent before it is answered.
      duplex: "half",
    } as RequestInit);
  // A body that sends `chunks` chunks of `size` bytes, then stops (or never
  // does, when `chunks` is Infinity), counting what was pulled from it. With
  // a `highWaterMark` of 0 nothing is pulled until something reads.
  function streamOf(chunks: number, size: number, highWaterMark = 1) {
    const seen = { pulled: 0, cancelled: false };
    const stream = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          if (seen.pulled >= chunks) return controller.close();
          seen.pulled += 1;
          controller.enqueue(new Uint8Array(size).fill(97));
        },
        cancel() {
          seen.cancelled = true;
        },
      },
      { highWaterMark },
    );
    return { stream, seen };
  }

  it("reads a body that arrives in many chunks, and holds exactly what was sent", async () => {
    const { stream, seen } = streamOf(8, CHUNK / 2);
    const body = await readBoundedBody(post(stream), 65_536);
    expect(body?.byteLength).toBe(65_536);
    expect(seen.pulled).toBeGreaterThanOrEqual(8);
    expect(seen.cancelled).toBe(false);
  });

  it("reads no body as an empty one", async () => {
    expect((await readBoundedBody(post(null), 65_536))?.byteLength).toBe(0);
  });

  it("stops at the first byte past the limit and cancels the sender", async () => {
    const { stream, seen } = streamOf(Infinity, CHUNK);
    expect(await readBoundedBody(post(stream), 65_536)).toBeNull();
    // Four chunks fill the limit; the fifth crosses it, and nothing more is
    // read.
    expect(seen.pulled).toBeLessThanOrEqual(5 + 1);
    expect(seen.cancelled).toBe(true);
  });

  it("answers 413 to a body that never ends, instead of reading it", async () => {
    const { stream, seen } = streamOf(Infinity, CHUNK);
    const response = await world.t.fetch("/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...bearer(await tokenFor()),
      },
      body: stream,
      duplex: "half",
    } as RequestInit);
    expect(response.status).toBe(413);
    expect(seen.cancelled).toBe(true);
    expect(seen.pulled).toBeLessThanOrEqual(6);
  });

  // The token is read before the body, so a sender that has no usable token
  // is told so without uploading anything: the stream is never opened.
  it.each([
    ["no token", {}, REALM],
    ["a malformed token", bearer(syntheticToken().slice(0, -1)), REALM_INVALID],
  ])(
    "answers 401 for %s without opening the body",
    async (_label, auth, realm) => {
      const tables = () =>
        world.t.run(async (ctx) => ({
          limits: await ctx.db.query("rateLimits").collect(),
          tokens: await ctx.db.query("mcpTokens").collect(),
        }));
      const before = await tables();
      const { stream, seen } = streamOf(Infinity, CHUNK, 0);
      const response = await world.t.fetch("/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...auth },
        body: stream,
        duplex: "half",
      } as RequestInit);
      expect(response.status).toBe(401);
      expect(response.headers.get("WWW-Authenticate")).toBe(realm);
      expect(seen).toEqual({ pulled: 0, cancelled: false });
      expect(stream.locked).toBe(false);
      expect(await tables()).toEqual(before);
    },
  );

  it("takes a chunked body with no Content-Length, up to the limit", async () => {
    const token = await tokenFor();
    const text = new TextEncoder().encode(JSON.stringify(PING));
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const byte of text) controller.enqueue(Uint8Array.of(byte));
        controller.close();
      },
    });
    const response = await world.t.fetch("/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...bearer(token) },
      body: stream,
      duplex: "half",
    } as RequestInit);
    expect(response.status).toBe(200);
  });

  describe("when the sender is slow", () => {
    const MARKER = "request-marker-9";
    const STALLED_MS = 6 * SECOND;
    const SLOW_MS = 4 * SECOND;
    const marker = new TextEncoder().encode(MARKER);
    const FIVE = new Uint8Array(5).fill(97);
    // Faked only inside a test, after its token exists, so the fixtures' own
    // work runs on real timers.
    const fakeTimers = () =>
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    afterEach(() => vi.useRealTimers());

    // A body that sends `sent` (when it is not empty) and then never another
    // byte. `started` settles once a read is waiting on it, which is after
    // the deadline's timer was set.
    function stalledStream(
      sent = new Uint8Array(0),
      cancel: () => void | Promise<void> = () => undefined,
    ) {
      const seen = { cancelled: false };
      let begin = () => {};
      const started = new Promise<void>((resolve) => (begin = resolve));
      let pending = sent.byteLength > 0;
      const stream = new ReadableStream<Uint8Array>(
        {
          pull(controller) {
            if (pending) {
              pending = false;
              return controller.enqueue(sent);
            }
            begin();
            return new Promise<void>(() => {});
          },
          cancel() {
            seen.cancelled = true;
            return cancel();
          },
        },
        { highWaterMark: 0 },
      );
      return { stream, seen, started };
    }

    // A body that never ends, in 16 KiB chunks, and whose cancel is `cancel`.
    function endlessStream(cancel: () => void | Promise<void>) {
      const seen = { cancelled: false };
      const stream = new ReadableStream<Uint8Array>({
        pull(controller) {
          controller.enqueue(new Uint8Array(CHUNK).fill(97));
        },
        cancel() {
          seen.cancelled = true;
          return cancel();
        },
      });
      return { stream, seen };
    }

    // The rejections nothing handled, read once the test is done: Node reports
    // one on the turn after it happens, so the clock is moved to give it one.
    function trackUnhandled() {
      const seen: unknown[] = [];
      const record = (reason: unknown) => seen.push(reason);
      process.on("unhandledRejection", record);
      return async () => {
        await vi.advanceTimersByTimeAsync(1);
        process.off("unhandledRejection", record);
        return seen;
      };
    }

    // A body that sends `pieces[i]` after waiting `gaps[i]` and then ends.
    // `started` settles once the first wait has begun, so a test knows when
    // to move the clock.
    function spacedStream(gaps: number[], pieces = gaps.map(() => FIVE)) {
      let sent = 0;
      let begin = () => {};
      const started = new Promise<void>((resolve) => (begin = resolve));
      const stream = new ReadableStream<Uint8Array>(
        {
          async pull(controller) {
            if (sent >= gaps.length) return controller.close();
            const wait = new Promise((resolve) =>
              setTimeout(resolve, gaps[sent]),
            );
            begin();
            await wait;
            controller.enqueue(pieces[sent++]);
          },
        },
        { highWaterMark: 0 },
      );
      return { stream, started };
    }

    // The read, and whether it has settled yet.
    function watch(stream: ReadableStream<Uint8Array>) {
      let settled = false;
      const read = readBoundedBody(post(stream), MAX_MCP_BODY_BYTES).finally(
        () => {
          settled = true;
        },
      );
      return { read, settled: () => settled };
    }

    it.each([
      ["no byte", new Uint8Array(0)],
      ["ten bytes", marker.slice(0, 10)],
    ])(
      "gives up on a sender that sends %s and then stalls, at the deadline",
      async (_label, sent) => {
        expect(MCP_BODY_READ_TIMEOUT_MS).toBe(10_000);
        fakeTimers();
        const { stream, seen, started } = stalledStream(sent);
        const { read, settled } = watch(stream);
        const timeout = expect(read).rejects.toBeInstanceOf(BodyReadTimeout);
        await started;
        expect(vi.getTimerCount()).toBe(1);
        await vi.advanceTimersByTimeAsync(MCP_BODY_READ_TIMEOUT_MS - 1);
        expect(settled()).toBe(false);
        expect(seen.cancelled).toBe(false);
        await vi.advanceTimersByTimeAsync(1);
        expect(settled()).toBe(true);
        await timeout;
        expect(seen.cancelled).toBe(true);
        expect(vi.getTimerCount()).toBe(0);
      },
    );

    it("times the whole read, not each chunk: two chunks 6 s apart are too slow", async () => {
      fakeTimers();
      const { read, settled } = watch(
        spacedStream([STALLED_MS, STALLED_MS]).stream,
      );
      const timeout = expect(read).rejects.toBeInstanceOf(BodyReadTimeout);
      await vi.advanceTimersByTimeAsync(MCP_BODY_READ_TIMEOUT_MS - 1);
      expect(settled()).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(settled()).toBe(true);
      await timeout;
    });

    it("takes a body that is slow but finishes in time: two chunks 4 s apart", async () => {
      fakeTimers();
      const { read } = watch(spacedStream([SLOW_MS, SLOW_MS]).stream);
      await vi.advanceTimersByTimeAsync(2 * SLOW_MS);
      expect((await read)?.byteLength).toBe(10);
      expect(vi.getTimerCount()).toBe(0);
    });

    it.each([
      ["is read whole", () => streamOf(2, 10).stream],
      ["is past the limit", () => streamOf(Infinity, CHUNK).stream],
      [
        "fails",
        () =>
          new ReadableStream<Uint8Array>({
            pull() {
              throw new Error("stream failed");
            },
          }),
      ],
    ])("leaves no timer running once a body %s", async (_label, makeStream) => {
      fakeTimers();
      await readBoundedBody(post(makeStream()), MAX_MCP_BODY_BYTES).catch(
        () => null,
      );
      expect(vi.getTimerCount()).toBe(0);
    });

    it("still gives up when cancelling the sender fails", async () => {
      fakeTimers();
      const { stream, started } = stalledStream(marker, () => {
        throw new Error("cancel failed");
      });
      const { read } = watch(stream);
      const timeout = expect(read).rejects.toBeInstanceOf(BodyReadTimeout);
      await started;
      await vi.advanceTimersByTimeAsync(MCP_BODY_READ_TIMEOUT_MS);
      await timeout;
    });

    it("does not wait for a sender that never acknowledges the cancel", async () => {
      fakeTimers();
      const { stream, started } = stalledStream(
        marker,
        () => new Promise(() => {}),
      );
      const { read, settled } = watch(stream);
      const timeout = expect(read).rejects.toBeInstanceOf(BodyReadTimeout);
      await started;
      await vi.advanceTimersByTimeAsync(MCP_BODY_READ_TIMEOUT_MS);
      expect(settled()).toBe(true);
      await timeout;
    });

    // Past the limit the read is over whatever the sender does about being
    // cancelled, so it must not wait: a sender that never acknowledges the
    // cancel, or fails to cancel, would otherwise outlast the deadline.
    const CANCELS: [string, () => void | Promise<void>][] = [
      ["never acknowledges the cancel", () => new Promise(() => {})],
      [
        "fails to cancel",
        () => {
          throw new Error("cancel failed");
        },
      ],
    ];

    it.each(CANCELS)(
      "refuses a body past the limit at once, though its sender %s",
      async (_label, cancel) => {
        fakeTimers();
        const unhandled = trackUnhandled();
        const { stream, seen } = endlessStream(cancel);
        const { read, settled } = watch(stream);
        await vi.advanceTimersByTimeAsync(SECOND);
        expect(settled()).toBe(true);
        expect(await read).toBeNull();
        expect(seen.cancelled).toBe(true);
        expect(vi.getTimerCount()).toBe(0);
        expect(await unhandled()).toEqual([]);
      },
    );

    it.each(CANCELS)(
      "answers 413 over HTTP to a body past the limit, though its sender %s",
      async (_label, cancel) => {
        fakeTimers();
        const unhandled = trackUnhandled();
        const { stream, seen } = endlessStream(cancel);
        const response = await world.t.fetch("/mcp", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...bearer(syntheticToken()),
          },
          body: stream,
          duplex: "half",
        } as RequestInit);
        expect(response.status).toBe(413);
        expect(await response.json()).toEqual({
          jsonrpc: "2.0",
          error: { code: INVALID_REQUEST, message: "Request body too large." },
        });
        expect(seen.cancelled).toBe(true);
        expect(await unhandled()).toEqual([]);
      },
    );

    // The token's shape is checked first, so a body that stalls is waited for
    // only when the token is well shaped; a real one, or one never issued.
    it.each([
      ["a token that was issued", () => tokenFor()],
      ["a well-shaped token that never was", async () => syntheticToken()],
    ])(
      "answers 408 to a body that stalls, sent with %s, and reads nothing",
      async (_label, makeToken) => {
        const token = await makeToken();
        const tables = () =>
          world.t.run(async (ctx) => ({
            limits: await ctx.db.query("rateLimits").collect(),
            tokens: await ctx.db.query("mcpTokens").collect(),
          }));
        const before = await tables();
        fakeTimers();
        const { stream, started } = stalledStream(marker);
        const pending = world.t.fetch("/mcp", {
          method: "POST",
          headers: { "Content-Type": "application/json", ...bearer(token) },
          body: stream,
          duplex: "half",
        } as RequestInit);
        await started;
        await vi.advanceTimersByTimeAsync(MCP_BODY_READ_TIMEOUT_MS);
        const response = await pending;
        const text = await response.text();
        vi.useRealTimers();
        expect(response.status).toBe(408);
        expect(JSON.parse(text)).toEqual({
          jsonrpc: "2.0",
          error: { code: INVALID_REQUEST, message: "Request body timed out." },
        });
        expect(response.headers.get("Cache-Control")).toBe("no-store");
        expect(response.headers.get("Content-Type")).toBe("application/json");
        expect(response.headers.get("WWW-Authenticate")).toBeNull();
        expect(response.headers.get("Access-Control-Allow-Origin")).toBeNull();
        for (const secret of [token, MARKER, "boom"])
          expect(text).not.toContain(secret);
        expect(await tables()).toEqual(before);
      },
    );

    it("answers 200 to a body that is slow but in time, over HTTP", async () => {
      const token = await tokenFor();
      fakeTimers();
      const text = new TextEncoder().encode(JSON.stringify(PING));
      const half = Math.floor(text.byteLength / 2);
      const { stream, started } = spacedStream(
        [SLOW_MS, SLOW_MS],
        [text.slice(0, half), text.slice(half)],
      );
      const pending = world.t.fetch("/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...bearer(token) },
        body: stream,
        duplex: "half",
      } as RequestInit);
      await started;
      await vi.advanceTimersByTimeAsync(2 * SLOW_MS);
      const response = await pending;
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        jsonrpc: "2.0",
        id: 1,
        result: {},
      });
    });
  });
});

describe("the bearer token", () => {
  const refused = (answer: McpAnswer, realm: string) => {
    expect(answer.status).toBe(401);
    expect(answer.headers.get("WWW-Authenticate")).toBe(realm);
    expect(errorOf(answer).code).toBe(INVALID_REQUEST);
  };

  it("is required: no Authorization header is 401 with the realm and no error code", async () => {
    const answer = await callMcp(world, PING);
    refused(answer, REALM);
    expect(errorOf(answer).message).toBe("Bearer token required.");
  });

  // A live token, so only the scheme can be why it is refused.
  it.each([
    ["the Basic scheme", (t: string) => `Basic ${t}`],
    ["a Token scheme", (t: string) => `Token ${t}`],
    ["a token with no scheme", (t: string) => t],
    ["a scheme with no token", () => "Bearer"],
    ["two tokens", (t: string) => `Bearer ${t} ${syntheticToken("b")}`],
  ])("is not read from %s", async (_label, header) => {
    const answer = await callMcp(world, PING, undefined, {
      Authorization: header(await tokenFor()),
    });
    expect(answer.status).toBe(401);
    expect(answer.headers.get("WWW-Authenticate")).toMatch(
      /^Bearer realm="mcp"/,
    );
  });

  it("takes the scheme in any letter case", async () => {
    const token = await tokenFor();
    const answer = await callMcp(world, PING, undefined, {
      Authorization: `bearer ${token}`,
    });
    expect(answer.status).toBe(200);
  });

  it.each([
    ["too short", `amr_pat_${"a".repeat(42)}`],
    ["too long", `amr_pat_${"a".repeat(44)}`],
    ["another prefix", `xyz_pat_${"a".repeat(43)}`],
    ["a plus sign", `amr_pat_${"a".repeat(42)}+`],
    ["padding", `amr_pat_${"a".repeat(42)}=`],
    ["no prefix", "a".repeat(51)],
  ])(
    "is refused when malformed (%s), with invalid_token",
    async (_l, token) => {
      refused(await callMcp(world, PING, token), REALM_INVALID);
    },
  );

  // With the switch off an admitted request answers 403: a malformed token
  // that answers 401 never reached admission, so no database call was made.
  it("is refused when malformed before admission reads anything", async () => {
    const good = await tokenFor();
    await setMcpSwitch(world, false);
    expect((await callMcp(world, PING, good)).status).toBe(403);
    expect((await callMcp(world, PING, syntheticToken())).status).toBe(403);
    refused(await callMcp(world, PING, "amr_pat_short"), REALM_INVALID);
    refused(await callMcp(world, PING, `${good}x`), REALM_INVALID);
  });

  it("is refused when unknown: well shaped, never issued", async () => {
    refused(await callMcp(world, PING, syntheticToken()), REALM_INVALID);
  });

  it("is refused once revoked, and a revoked one does not revive", async () => {
    const token = await tokenFor();
    const [row] = await world.t.run((ctx) =>
      ctx.db.query("mcpTokens").collect(),
    );
    expect((await callMcp(world, PING, token)).status).toBe(200);
    await world.as("pilot").mutation(api.mcpTokens.revoke, { id: row._id });
    refused(await callMcp(world, PING, token), REALM_INVALID);
    await setMcpSwitch(world, false);
    await setMcpSwitch(world, true);
    refused(await callMcp(world, PING, token), REALM_INVALID);
  });

  it("is refused the moment it expires", async () => {
    const created = await createToken(world, "pilot");
    vi.setSystemTime(created.expiresAt - 1);
    expect((await callMcp(world, PING, created.token)).status).toBe(200);
    vi.setSystemTime(created.expiresAt);
    refused(await callMcp(world, PING, created.token), REALM_INVALID);
  });

  it("is refused once its owner is disabled, and works again only if they are re-enabled", async () => {
    const token = await tokenFor();
    const owner = world.ids.pilot.userId;
    await world.t.run((ctx) => ctx.db.patch(owner, { active: false }));
    refused(await callMcp(world, PING, token), REALM_INVALID);
    await world.t.run((ctx) => ctx.db.patch(owner, { active: true }));
    expect((await callMcp(world, PING, token)).status).toBe(200);
  });

  it("is refused for an owner whose account is gone", async () => {
    const token = await tokenFor();
    await world.t.run((ctx) => ctx.db.delete(world.ids.pilot.userId));
    refused(await callMcp(world, PING, token), REALM_INVALID);
  });
});

describe("the system administrator's switch", () => {
  it("answers a valid token 403 with the off message while it is off", async () => {
    const token = await tokenFor();
    await setMcpSwitch(world, false);
    const answer = await callMcp(world, PING, token);
    expect(answer.status).toBe(403);
    expect(errorOf(answer).message).toBe(MCP_OFF_MESSAGE);
    expect(answer.headers.get("WWW-Authenticate")).toBeNull();
  });

  it("stops existing tokens at once, and unrevoked ones work again when it is turned on", async () => {
    const pilot = await tokenFor();
    const other = await tokenFor("untracked");
    expect((await callMcp(world, PING, pilot)).status).toBe(200);
    await setMcpSwitch(world, false);
    for (const token of [pilot, other])
      expect((await callMcp(world, PING, token)).status).toBe(403);
    await setMcpSwitch(world, true);
    for (const token of [pilot, other])
      expect((await callMcp(world, PING, token)).status).toBe(200);
  });

  it("is off on a deployment where it was never turned on", async () => {
    const fresh = await seedMcpWorld();
    const answer = await callMcp(fresh, PING, syntheticToken());
    expect(answer.status).toBe(403);
    expect(errorOf(answer).message).toBe(MCP_OFF_MESSAGE);
  });
});

describe("a token's allowances", () => {
  it(`allows ${MCP_REQUESTS_PER_MINUTE} requests a minute and answers the next 429 with Retry-After: 60`, async () => {
    const token = await tokenFor();
    for (let i = 0; i < MCP_REQUESTS_PER_MINUTE; i++)
      expect((await callMcp(world, PING, token)).status).toBe(200);
    const answer = await callMcp(world, PING, token);
    expect(answer.status).toBe(429);
    expect(answer.headers.get("Retry-After")).toBe("60");
    expect(errorOf(answer).message).toBe(MCP_RATE_LIMITED);
    vi.setSystemTime(Date.now() + MINUTE);
    expect((await callMcp(world, PING, token)).status).toBe(200);
  });

  it("is spent per token: another token, even of the same person, is not slowed", async () => {
    const busy = await tokenFor();
    const second = await tokenFor();
    const theirs = await tokenFor("untracked");
    for (let i = 0; i < MCP_REQUESTS_PER_MINUTE; i++)
      await callMcp(world, PING, busy);
    expect((await callMcp(world, PING, busy)).status).toBe(429);
    for (const token of [second, theirs])
      expect((await callMcp(world, PING, token)).status).toBe(200);
  });

  it(`allows ${MCP_REQUESTS_PER_DAY} requests a day and answers the next 429`, async () => {
    const token = await tokenFor();
    const [row] = await world.t.run((ctx) =>
      ctx.db.query("mcpTokens").collect(),
    );
    const now = Date.now();
    await world.t.run((ctx) =>
      ctx.db.insert("rateLimits", {
        key: `mcp:day:${row._id}`,
        windowStart: now - (now % DAY),
        count: MCP_REQUESTS_PER_DAY - 1,
      }),
    );
    expect((await callMcp(world, PING, token)).status).toBe(200);
    const answer = await callMcp(world, PING, token);
    expect(answer.status).toBe(429);
    expect(answer.headers.get("Retry-After")).toBe("60");
    vi.setSystemTime(now - (now % DAY) + DAY + 10 * SECOND);
    expect((await callMcp(world, PING, token)).status).toBe(200);
  });

  it("is not spent by a refused request: a bad token, an Origin or a bad body", async () => {
    const token = await tokenFor();
    await callMcp(world, PING, syntheticToken());
    await callMcp(world, PING, token, { Origin: SITE_URL });
    await callMcp(world, padded(MAX_MCP_BODY_BYTES + 1), token);
    const counters = await world.t.run((ctx) =>
      ctx.db.query("rateLimits").collect(),
    );
    expect(counters.filter((c) => c.key.startsWith("mcp:"))).toEqual([]);
  });
});

describe("a failure nobody expected", () => {
  const marker = "request-marker-7";
  const message = (extra = "") =>
    `{"jsonrpc":"2.0","id":1,"method":"ping","params":{"x":"${marker}"${extra}}}`;

  it("answers one fixed error, uncacheable, with no detail and none of the request", async () => {
    const token = await tokenFor();
    failing.message = `boom ${token} at /home/secret/path.ts:1`;
    const answer = await callMcp(world, message(), token);
    expect(answer.status).toBe(500);
    expect(answer.json).toEqual({
      jsonrpc: "2.0",
      error: { code: INTERNAL_ERROR, message: "Internal error." },
    });
    expect(answer.headers.get("Cache-Control")).toBe("no-store");
    expect(answer.headers.get("Content-Type")).toBe("application/json");
    expect(answer.headers.get("Access-Control-Allow-Origin")).toBeNull();
    for (const secret of [token, "boom", "secret", marker])
      expect(answer.text).not.toContain(secret);
  });

  it("writes no change-log row, and the next request is answered as usual", async () => {
    const token = await tokenFor();
    const before = await world.t.run((ctx) => ctx.db.query("audit").collect());
    failing.message = "boom";
    expect((await callMcp(world, message(), token)).status).toBe(500);
    failing.message = "";
    const after = await world.t.run((ctx) => ctx.db.query("audit").collect());
    expect(after).toHaveLength(before.length);
    expect((await callMcp(world, PING, token)).status).toBe(200);
  });

  it("is not what a refusal looks like: a refused request never reaches answerMcp", async () => {
    failing.message = "boom";
    expect((await callMcp(world, PING)).status).toBe(401);
    expect(
      (await callMcp(world, PING, undefined, { Origin: "x" })).status,
    ).toBe(403);
  });
});

describe("arguments nested past the stack", () => {
  const nested = (depth: number) =>
    `{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"list_aircraft","arguments":{"a":${"[".repeat(depth)}${"]".repeat(depth)}}}}`;

  it("are refused as too long, uncacheable, not as a failure of the endpoint", async () => {
    const answer = await callMcp(world, nested(5000), await tokenFor());
    expect(answer.status).toBe(200);
    expect(errorOf(answer)).toEqual({
      code: -32602,
      message: "Tool arguments are too long.",
    });
    expect(answer.headers.get("Cache-Control")).toBe("no-store");
  });

  it("still run when they fit: 1,000 levels, and the deepest 4,000 characters allow", async () => {
    const token = await tokenFor();
    for (const depth of [1000, 1997]) {
      const answer = await callMcp(world, nested(depth), token);
      expect(answer.status, String(depth)).toBe(200);
      expect(answer.json, String(depth)).toHaveProperty("result.content");
    }
  });
});

describe("every answer", () => {
  // One request of each kind the endpoint can refuse or serve.
  async function answers(): Promise<McpAnswer[]> {
    const token = await tokenFor();
    const revoked = await tokenFor("untracked");
    const rows = await world.t.run((ctx) =>
      ctx.db.query("mcpTokens").collect(),
    );
    const row = rows.find((r) => r.userId === world.ids.untracked.userId)!;
    await world.as("untracked").mutation(api.mcpTokens.revoke, { id: row._id });
    const get = await world.t.fetch("/mcp", { method: "GET" });
    return [
      await callMcp(world, PING, token),
      await callMcp(world, PING),
      await callMcp(world, PING, "amr_pat_short"),
      await callMcp(world, PING, syntheticToken()),
      await callMcp(world, PING, revoked),
      await callMcp(world, PING, token, { Origin: SITE_URL }),
      await callMcp(world, PING, token, { "Content-Type": "text/plain" }),
      await callMcp(world, PING, token, { Accept: "text/html" }),
      await callMcp(world, padded(MAX_MCP_BODY_BYTES + 1), token),
      await callMcp(world, "not json", token),
      await callMcp(world, { jsonrpc: "2.0", method: "ping" }, token),
      {
        status: get.status,
        headers: get.headers,
        text: await get.text(),
        json: null,
      },
    ];
  }

  it("is not to be cached, and carries no cross-origin header", async () => {
    const all = await answers();
    expect(new Set(all.map((a) => a.status))).toEqual(
      new Set([200, 202, 400, 401, 403, 405, 406, 413, 415]),
    );
    for (const answer of all) {
      expect(answer.headers.get("Cache-Control")).toBe("no-store");
      const crossOrigin = [...answer.headers.keys()].filter((name) =>
        name.toLowerCase().startsWith("access-control-"),
      );
      expect(crossOrigin).toEqual([]);
    }
  });

  it("holds no token, hash, email, path or stack in a refusal", async () => {
    const created = await createToken(world, "managerA", "Scan");
    const hash = await sha256Hex(created.token);
    const users = await world.t.run((ctx) => ctx.db.query("users").collect());
    const secrets = [
      created.token,
      created.token.slice("amr_pat_".length),
      hash,
      ...users.flatMap((u) =>
        [u.email, u.name].filter((s): s is string => !!s),
      ),
    ];
    const probes = [
      ...(await answers()),
      await callMcp(world, PING, created.token, { Origin: SITE_URL }),
      await callMcp(world, "x", created.token),
    ];
    for (const { text } of probes) {
      for (const secret of secrets) expect(text).not.toContain(secret);
      expect(text).not.toMatch(
        /example\.test|node_modules|\.tsx?:|\bat \w+ \(|Error:|\/home\/|convex\//,
      );
    }
  });
});
