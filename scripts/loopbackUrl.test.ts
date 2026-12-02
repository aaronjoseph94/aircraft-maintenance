/**
 * Responsibility: Pins the local smoke test's own check of its backend URL:
 *   plain http to localhost or 127.0.0.1 with a port, and nothing else.
 * Layer: Test. Pure function, no I/O.
 * Dependencies: vitest, scripts/loopbackUrl.ts.
 *
 * @vitest-environment node
 */
import { describe, expect, it } from "vitest";
import { loopbackBackendOrigin } from "./loopbackUrl";

const REFUSAL =
  "The local smoke test runs only against a backend on this machine: VITE_CONVEX_URL must be a plain http URL to localhost or 127.0.0.1 with a port.";

describe("loopbackBackendOrigin", () => {
  it("passes a backend on this machine, as its origin", () => {
    expect(loopbackBackendOrigin("http://127.0.0.1:3210")).toBe(
      "http://127.0.0.1:3210",
    );
    expect(loopbackBackendOrigin("http://localhost:3210/")).toBe(
      "http://localhost:3210",
    );
  });

  it("refuses any other host, scheme or form without repeating the value", () => {
    for (const url of [
      // A pattern on the text reads localhost here; the host is evil.example.
      "http://localhost:1@evil.example",
      "http://user:secret-part@localhost:3210",
      "http://user@localhost:3210",
      "http://:secret-part@127.0.0.1:3210",
      "https://localhost:3210",
      "http://localhost",
      "http://127.0.0.1.evil.example:3210",
      "http://localhost.evil.example:3210",
      "http://[::1]:3210",
      "not a url",
      "",
    ]) {
      expect(() => loopbackBackendOrigin(url), url).toThrow(new Error(REFUSAL));
    }
  });
});
