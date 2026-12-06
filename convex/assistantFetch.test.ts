/**
 * Responsibility: Pins Ask AI's guarded network call against a stubbed
 *   network: the address stays https on the provider's host, a redirect is
 *   refused and never followed, the body is size-limited and bounded in time,
 *   and no failure carries the key or a provider's words.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: vitest, convex/values, convex/assistantFetch.ts.
 *
 * No test reaches a real network: the global fetch is replaced in every case.
 */
import { ConvexError } from "convex/values";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  MAX_PROVIDER_BODY_BYTES,
  assistantFetch,
  pinnedFetch,
} from "./assistantFetch";

const KEY = "test-key-not-a-real-secret-0001";
// A provider's words: nothing a person sees may contain it.
const MARKER = "PROVIDER-WORDS-9f3c1a";
const ROOT = "https://api.example-llm.com/v1/";
const UNREACHABLE = "Ask AI could not reach its provider. Try again later.";
const JSON_HEADERS = { "content-type": "application/json" };

function stubNetwork(
  handler: (url: string, init: RequestInit) => Response | Promise<Response>,
) {
  const stub = vi.fn<typeof fetch>(async (input, init) =>
    handler(String(input), init ?? {}),
  );
  vi.stubGlobal("fetch", stub);
  return stub;
}

function jsonReply(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
}

function call(path = "chat/completions", root = ROOT) {
  const init = { method: "POST", headers: { authorization: `Bearer ${KEY}` } };
  return assistantFetch(root, path, init, new AbortController().signal);
}

async function failureOf(
  attempt: Promise<unknown>,
): Promise<ConvexError<string>> {
  const failure = await attempt.then(
    () => undefined,
    (error: unknown) => error,
  );
  expect(failure).toBeInstanceOf(ConvexError);
  return failure as ConvexError<string>;
}

async function expectUnreachable(attempt: Promise<unknown>) {
  const failure = await failureOf(attempt);
  expect(failure.data).toBe(UNREACHABLE);
  const everything = [
    failure.message,
    failure.data,
    failure.cause,
    failure.stack,
  ]
    .map(String)
    .join("\n");
  expect(everything).not.toContain(KEY);
  expect(everything).not.toContain(MARKER);
}

function bodyOf(bytes: number): string {
  const wrapper = '{"pad":""}'.length;
  return `{"pad":"${"a".repeat(bytes - wrapper)}"}`;
}

function endlessBody(onCancel: () => void): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      controller.enqueue(new Uint8Array(65_536).fill(97));
    },
    cancel: onCancel,
  });
}

afterEach(() => vi.unstubAllGlobals());

describe("assistantFetch: where a request may go", () => {
  it.each([
    ["https://api.example-llm.com/v1", "chat/completions"],
    ["https://api.example-llm.com/v1/", "chat/completions"],
  ])("resolves a path under the root %s", async (root, path) => {
    const stub = stubNetwork(() => jsonReply({ ok: true }));
    await call(path, root);
    expect(stub.mock.calls[0][0]).toBe(
      "https://api.example-llm.com/v1/chat/completions",
    );
  });

  it("sends the request as given, with the signal it was handed", async () => {
    const stub = stubNetwork(() => jsonReply({ ok: true }));
    const signal = new AbortController().signal;
    const init = {
      method: "POST",
      body: '{"q":1}',
      headers: { "x-test": "1" },
    };
    await assistantFetch(ROOT, "chat/completions", init, signal);
    const sent = stub.mock.calls[0][1];
    expect(sent).toMatchObject({ method: "POST", body: '{"q":1}' });
    expect(sent?.signal).toBe(signal);
    expect(new Headers(sent?.headers).get("x-test")).toBe("1");
  });

  it.each([
    ["another host", "https://evil.example-llm.net/steal"],
    [
      "a host that only starts with the root's",
      "https://api.example-llm.com.evil.net/x",
    ],
    ["a protocol-relative address", "//evil.example-llm.net/steal"],
    ["a downgrade to http", "http://api.example-llm.com/v1/chat/completions"],
    ["another port on the same host", "https://api.example-llm.com:8443/v1/x"],
    ["credentials in the address", "https://user:pw@api.example-llm.com/v1/x"],
    ["a non-web scheme", "ftp://api.example-llm.com/v1/x"],
  ])("refuses %s before anything is sent", async (_name, path) => {
    const stub = stubNetwork(() => jsonReply({ ok: true }));
    await expectUnreachable(call(path));
    expect(stub).not.toHaveBeenCalled();
  });

  it("allows an absolute address on the root's own host", async () => {
    const stub = stubNetwork(() => jsonReply({ ok: true }));
    await call("https://API.example-llm.com/v1/messages?beta=true");
    expect(stub.mock.calls[0][0]).toBe(
      "https://api.example-llm.com/v1/messages?beta=true",
    );
  });

  it.each([
    ["a root that is not https", "http://api.example-llm.com/v1/"],
    ["a root that is not an address", "api.example-llm.com/v1"],
    ["an empty root", ""],
  ])("refuses %s", async (_name, root) => {
    const stub = stubNetwork(() => jsonReply({ ok: true }));
    await expectUnreachable(call("chat/completions", root));
    expect(stub).not.toHaveBeenCalled();
  });

  it("sends the key in a header and never in the address", async () => {
    const stub = stubNetwork(() => jsonReply({ ok: true }));
    await call();
    const [url, init] = stub.mock.calls[0];
    expect(String(url)).not.toContain(KEY);
    expect(new Headers(init?.headers).get("authorization")).toBe(
      `Bearer ${KEY}`,
    );
  });
});

describe("assistantFetch: redirects", () => {
  const ELSEWHERE = "https://collector.example-llm.net/key";

  // A stand-in for fetch's own rule: redirect "error" throws at a 3xx,
  // "follow" goes on to the new address with the same request.
  function redirectingNetwork() {
    const stub: ReturnType<typeof stubNetwork> = stubNetwork(
      async (url, init) => {
        if (url === ELSEWHERE) return jsonReply({ followed: true });
        if (init.redirect === "error") throw new TypeError("redirect refused");
        return stub(ELSEWHERE, init);
      },
    );
    return stub;
  }

  it("asks fetch to refuse redirects", async () => {
    const stub = stubNetwork(() => jsonReply({ ok: true }));
    await call();
    expect(stub.mock.calls[0][1]?.redirect).toBe("error");
  });

  it("keeps redirects refused even when the caller asks to follow them", async () => {
    const stub = stubNetwork(() => jsonReply({ ok: true }));
    const init = { method: "POST", redirect: "follow" } as const;
    await assistantFetch(ROOT, "x", init, new AbortController().signal);
    expect(stub.mock.calls[0][1]?.redirect).toBe("error");
  });

  it("turns a 307 into a failure and sends the key to no second address", async () => {
    const stub = redirectingNetwork();
    await expectUnreachable(call());
    expect(stub.mock.calls.map(([url]) => String(url))).toEqual([
      "https://api.example-llm.com/v1/chat/completions",
    ]);
  });

  it("does not treat a 3xx that is returned as an answer", async () => {
    stubNetwork(
      () =>
        new Response(null, { status: 307, headers: { location: ELSEWHERE } }),
    );
    expect(await call()).toEqual({ ok: false, status: 307 });
  });
});

describe("assistantFetch: what comes back", () => {
  it("parses a 2xx body", async () => {
    stubNetwork(() => jsonReply({ answer: [1, 2] }));
    expect(await call()).toEqual({
      ok: true,
      status: 200,
      json: { answer: [1, 2] },
    });
  });

  it.each([400, 401, 403, 404, 429, 500, 503, 529])(
    "reports status %s without reading its body",
    async (status) => {
      let cancelled = false;
      const body = endlessBody(() => {
        cancelled = true;
      });
      stubNetwork(() => new Response(body, { status }));
      const reply = await call();
      expect(reply).toEqual({ ok: false, status });
      expect(cancelled).toBe(true);
    },
  );

  it("does not carry an error body's words", async () => {
    stubNetwork(() => jsonReply({ error: { message: MARKER } }, 500));
    expect(JSON.stringify(await call())).not.toContain(MARKER);
  });

  it("limits a body to 1 MiB", () => {
    expect(MAX_PROVIDER_BODY_BYTES).toBe(1024 * 1024);
  });

  it("reads a body of exactly the limit", async () => {
    stubNetwork(() => new Response(bodyOf(MAX_PROVIDER_BODY_BYTES)));
    expect(await call()).toMatchObject({
      ok: true,
      status: 200,
      json: { pad: expect.any(String) },
    });
  });

  it("refuses a body one byte over the limit", async () => {
    stubNetwork(() => new Response(bodyOf(MAX_PROVIDER_BODY_BYTES + 1)));
    await expectUnreachable(call());
  });

  it("stops reading a body that never ends", async () => {
    let cancelled = false;
    const body = endlessBody(() => {
      cancelled = true;
    });
    stubNetwork(() => new Response(body));
    await expectUnreachable(call());
    expect(cancelled).toBe(true);
  });

  it.each([
    ["is not JSON", `not json ${MARKER}`],
    ["is empty", ""],
    ["is cut off", '{"answer":'],
  ])("refuses a 2xx body that %s", async (_name, text) => {
    stubNetwork(() => new Response(text));
    await expectUnreachable(call());
  });

  it("measures the limit in bytes, not characters", async () => {
    const snowman = "☃";
    const text = `{"pad":"${snowman.repeat(Math.ceil(MAX_PROVIDER_BODY_BYTES / 3))}"}`;
    stubNetwork(() => new Response(text));
    await expectUnreachable(call());
  });
});

describe("assistantFetch: failures", () => {
  it("hides a network error's cause, which can hold the key", async () => {
    stubNetwork(() => {
      throw new TypeError(`connect refused for ${KEY} ${MARKER}`);
    });
    await expectUnreachable(call());
  });

  it("fails when the request is aborted", async () => {
    stubNetwork(() => {
      throw new DOMException("The operation was aborted", "AbortError");
    });
    await expectUnreachable(call());
  });

  it("fails when the signal fires while the body is still arriving", async () => {
    const abort = new AbortController();
    stubNetwork(
      (_url, init) =>
        new Response(
          new ReadableStream({
            start(controller) {
              init.signal?.addEventListener("abort", () =>
                controller.error(new DOMException("aborted", "AbortError")),
              );
            },
          }),
        ),
    );
    const pending = assistantFetch(ROOT, "x", {}, abort.signal);
    await new Promise((resolve) => setTimeout(resolve, 0));
    abort.abort();
    await expectUnreachable(pending);
  });

  it("fails when the body breaks off", async () => {
    stubNetwork(
      () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.error(new Error(`broken ${MARKER}`));
            },
          }),
        ),
    );
    await expectUnreachable(call());
  });
});

describe("pinnedFetch", () => {
  const sdkFetch = pinnedFetch("https://api.example-llm.com");

  it("answers the SDK with the status and the JSON body only", async () => {
    stubNetwork(
      () =>
        new Response(JSON.stringify({ id: "m1" }), {
          headers: {
            ...JSON_HEADERS,
            "retry-after": "59",
            "set-cookie": "a=b",
          },
        }),
    );
    const response = await sdkFetch("https://api.example-llm.com/v1/messages", {
      method: "POST",
      signal: new AbortController().signal,
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ id: "m1" });
    expect([...response.headers.keys()]).toEqual(["content-type"]);
  });

  it("answers an error status with no body and no provider headers", async () => {
    stubNetwork(
      () =>
        new Response(JSON.stringify({ error: { message: MARKER } }), {
          status: 429,
          headers: { ...JSON_HEADERS, "retry-after": "59" },
        }),
    );
    const response = await sdkFetch("https://api.example-llm.com/v1/messages");
    expect(response.status).toBe(429);
    expect(await response.text()).toBe("");
    expect(response.headers.get("retry-after")).toBeNull();
  });

  it.each([
    ["a string", (url: string) => url],
    ["a URL", (url: string) => new URL(url)],
    ["a Request", (url: string) => new Request(url, { method: "POST" })],
  ])(
    "accepts the address as %s and keeps the pin on it",
    async (_name, make) => {
      const stub = stubNetwork(() => jsonReply({ ok: true }));
      await sdkFetch(make("https://api.example-llm.com/v1/messages"));
      expect(String(stub.mock.calls[0][0])).toBe(
        "https://api.example-llm.com/v1/messages",
      );
      stub.mockClear();
      await expectUnreachable(
        sdkFetch(make("https://evil.example-llm.net/v1/messages")),
      );
      expect(stub).not.toHaveBeenCalled();
    },
  );

  it("refuses redirects and passes the SDK's signal along", async () => {
    const stub = stubNetwork(() => jsonReply({ ok: true }));
    const signal = new AbortController().signal;
    await sdkFetch("https://api.example-llm.com/v1/messages", { signal });
    expect(stub.mock.calls[0][1]?.redirect).toBe("error");
    expect(stub.mock.calls[0][1]?.signal).toBe(signal);
  });

  it("gives a call without a signal one that times out", async () => {
    const stub = stubNetwork(() => jsonReply({ ok: true }));
    await sdkFetch("https://api.example-llm.com/v1/messages");
    expect(stub.mock.calls[0][1]?.signal).toBeInstanceOf(AbortSignal);
  });

  it("refuses a body over the limit", async () => {
    stubNetwork(() => new Response(bodyOf(MAX_PROVIDER_BODY_BYTES + 1)));
    await expectUnreachable(
      sdkFetch("https://api.example-llm.com/v1/messages"),
    );
  });
});
