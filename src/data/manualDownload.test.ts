/**
 * Responsibility: Pins how a manual downloads through its file link: in
 *   ranged parts, renewing an expired link once, and failing with messages
 *   the user can act on.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/data/manualDownload.ts.
 */
// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  downloadManualFile,
  MANUAL_PART_BYTES,
  ManualDownloadError,
  streamManualFile,
} from "./manualDownload";

const LINK = "https://deployment.convex.site/files/v1/token";
const LOST =
  "The manual could not be downloaded because the connection to the file server was lost. Check the connection and try again.";
const BAD_REPLY =
  "The file server sent an unexpected reply, so the manual was not downloaded. Try again; if it keeps happening, tell a system administrator.";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// A file server that honours Range as convex/fileTokens.ts does, recording
// each request's URL and Range header.
function serveFile(size: number) {
  const requests: { url: string; range: string | null }[] = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const range = new Headers(init?.headers).get("Range");
    requests.push({ url, range });
    const [start, end] = (range ?? "").slice(6).split("-").map(Number);
    const last = Math.min(end, size - 1);
    return new Response(new Uint8Array(last - start + 1).fill(start % 256), {
      status: 206,
      headers: { "Content-Range": `bytes ${start}-${last}/${size}` },
    });
  });
  return requests;
}

function stubFetch(answer: (call: number) => Response | Promise<Response>) {
  let call = 0;
  vi.stubGlobal("fetch", async () => answer(call++));
}

describe("downloadManualFile", () => {
  it("asks for the file in parts until the reported size arrives", async () => {
    const size = 2 * MANUAL_PART_BYTES + 10;
    const requests = serveFile(size);
    const file = await downloadManualFile(async () => LINK);
    expect(file.size).toBe(size);
    expect(file.type).toBe("application/pdf");
    expect(requests).toEqual([
      { url: LINK, range: `bytes=0-${MANUAL_PART_BYTES - 1}` },
      {
        url: LINK,
        range: `bytes=${MANUAL_PART_BYTES}-${2 * MANUAL_PART_BYTES - 1}`,
      },
      {
        url: LINK,
        range: `bytes=${2 * MANUAL_PART_BYTES}-${3 * MANUAL_PART_BYTES - 1}`,
      },
    ]);
  });

  it("reads a server's whole-file answer as is", async () => {
    stubFetch(() => new Response("whole pdf"));
    const file = await downloadManualFile(async () => LINK);
    expect(await file.text()).toBe("whole pdf");
  });

  it("reads a blob link whole, without a range, and releases it", async () => {
    const revoke = vi.spyOn(URL, "revokeObjectURL");
    const asked: (string | null)[] = [];
    vi.stubGlobal("fetch", async (_url: string, init?: RequestInit) => {
      asked.push(new Headers(init?.headers).get("Range"));
      return new Response("demo pdf");
    });
    const file = await downloadManualFile(async () => "blob:demo-1");
    expect(await file.text()).toBe("demo pdf");
    expect(asked).toEqual([null]);
    expect(revoke).toHaveBeenCalledWith("blob:demo-1");
  });

  it("asks for a fresh link once per part when a link expires", async () => {
    const openLink = vi.fn(async () => LINK);
    stubFetch((call) =>
      call === 0
        ? new Response("This link has expired.", { status: 403 })
        : new Response("pdf", {
            status: 206,
            headers: { "Content-Range": "bytes 0-2/3" },
          }),
    );
    expect(await (await downloadManualFile(openLink)).text()).toBe("pdf");
    expect(openLink).toHaveBeenCalledTimes(2);
    openLink.mockClear();
    const parts = ["bytes 0-2/6", "bytes 3-5/6"];
    stubFetch((call) =>
      call % 2 === 0
        ? new Response(null, { status: 403 })
        : new Response("pdf", {
            status: 206,
            headers: { "Content-Range": parts[(call - 1) / 2] },
          }),
    );
    expect(await (await downloadManualFile(openLink)).text()).toBe("pdfpdf");
    expect(openLink).toHaveBeenCalledTimes(3);
    stubFetch(() => new Response(null, { status: 403 }));
    await expect(downloadManualFile(openLink)).rejects.toThrow(
      "The link to this manual expired before it finished downloading. Open the manual again.",
    );
  });

  it("names a missing file and any other refusal", async () => {
    stubFetch(() => new Response(null, { status: 404 }));
    await expect(downloadManualFile(async () => LINK)).rejects.toThrow(
      "This manual's file is no longer stored. Ask a Flight Program administrator to upload it again.",
    );
    stubFetch(() => new Response(null, { status: 502 }));
    await expect(downloadManualFile(async () => LINK)).rejects.toThrow(
      "The manual could not be downloaded (the file server answered 502). Try again; if it keeps happening, tell a system administrator.",
    );
  });

  it("turns the browser's network errors into one the user can act on", async () => {
    stubFetch(() => {
      throw new TypeError("Failed to fetch");
    });
    const refused = downloadManualFile(async () => LINK);
    await expect(refused).rejects.toBeInstanceOf(ManualDownloadError);
    await expect(refused).rejects.toThrow(LOST);
    // The body breaking off, as when Convex drops a response past 100 MiB.
    stubFetch(
      () =>
        new Response(
          new ReadableStream({
            start(stream) {
              stream.enqueue(new Uint8Array(4));
              stream.error(new TypeError("Failed to fetch"));
            },
          }),
          { status: 206, headers: { "Content-Range": "bytes 0-9/10" } },
        ),
    );
    await expect(downloadManualFile(async () => LINK)).rejects.toThrow(LOST);
  });

  it("refuses a part that is not the one asked for, or arrives short", async () => {
    let calls = 0;
    stubFetch(() => {
      calls += 1;
      return new Response("pdf", {
        status: 206,
        headers: { "Content-Range": "bytes 5-7/10" },
      });
    });
    await expect(downloadManualFile(async () => LINK)).rejects.toThrow(
      BAD_REPLY,
    );
    // Refused at the first part; without the start check the download's
    // request bound would stop it only after one request per byte.
    expect(calls).toBe(1);
    stubFetch(
      () =>
        new Response("pdf", {
          status: 206,
          headers: { "Content-Range": "bytes 0-9/10" },
        }),
    );
    await expect(downloadManualFile(async () => LINK)).rejects.toThrow(
      BAD_REPLY,
    );
  });

  it("refuses a whole-file answer after the first part", async () => {
    stubFetch((call) =>
      call === 0
        ? new Response("pdf", {
            status: 206,
            headers: { "Content-Range": "bytes 0-2/6" },
          })
        : new Response("pdfpdf"),
    );
    await expect(downloadManualFile(async () => LINK)).rejects.toThrow(
      BAD_REPLY,
    );
  });

  it("says access ended when a fresh link is refused part-way", async () => {
    const openLink = vi
      .fn<() => Promise<string>>()
      .mockResolvedValueOnce(LINK)
      .mockRejectedValueOnce(
        new Error("[CONVEX M(fileLinks:links)] Server Error"),
      );
    stubFetch((call) =>
      call === 0
        ? new Response("pdf", {
            status: 206,
            headers: { "Content-Range": "bytes 0-2/6" },
          })
        : new Response(null, { status: 403 }),
    );
    const refused = downloadManualFile(openLink);
    await expect(refused).rejects.toBeInstanceOf(ManualDownloadError);
    await expect(refused).rejects.toThrow(
      "You no longer have access to this manual, so the download stopped.",
    );
  });

  it("never names the link or the browser's own error in a message", async () => {
    const answers = [
      () => new Response(null, { status: 403 }),
      () => new Response(null, { status: 404 }),
      () => new Response(null, { status: 500 }),
      () => {
        throw new TypeError(`Failed to fetch ${LINK}`);
      },
    ];
    for (const answer of answers) {
      stubFetch(answer);
      const error: unknown = await downloadManualFile(async () => LINK).catch(
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(ManualDownloadError);
      expect((error as Error).message).not.toMatch(/convex|token|Failed/);
    }
  });

  it("refuses a later part that describes a file of another size", async () => {
    const parts = ["bytes 0-2/6", "bytes 3-5/9", "bytes 6-8/9"];
    stubFetch(
      (call) =>
        new Response("pdf", {
          status: 206,
          headers: { "Content-Range": parts[call] },
        }),
    );
    await expect(downloadManualFile(async () => LINK)).rejects.toThrow(
      BAD_REPLY,
    );
  });

  it("stops with the signal's reason when aborted", async () => {
    const controller = new AbortController();
    vi.stubGlobal("fetch", async (_url: string, init?: RequestInit) => {
      controller.abort(new DOMException("Closed", "AbortError"));
      throw init?.signal?.reason;
    });
    await expect(
      downloadManualFile(async () => LINK, controller.signal),
    ).rejects.toMatchObject({ name: "AbortError", message: "Closed" });
  });
});

describe("streamManualFile", () => {
  it("asks for the next part only as the stream is read", async () => {
    const requests = serveFile(MANUAL_PART_BYTES + 1);
    const reader = streamManualFile(async () => LINK).getReader();
    await reader.read();
    expect(requests).toHaveLength(1);
    await reader.cancel();
    expect(requests).toHaveLength(1);
  });
});
