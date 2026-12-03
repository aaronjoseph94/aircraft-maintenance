/**
 * Responsibility: A stand-in for an install's Convex site that answers the
 *   public branding route and its images, and can fail on demand, for the
 *   Worker's tests.
 * Layer: Test. Node HTTP server on 127.0.0.1 only; never shipped.
 * Dependencies: node:http, node:net (types), src/domain/branding.ts.
 */
import { createServer, type ServerResponse } from "node:http";
import type { Socket } from "node:net";
import {
  PUBLIC_BRANDING_PATH,
  type PublicBranding,
} from "../../src/domain/branding";

/** How the site answers: as Convex does, or as each failure looks. */
export type FakeSiteMode = "down" | "slow" | "invalid" | "ok";

/** A running fake site. */
export interface FakeConvexSite {
  /** Its origin, `http://127.0.0.1:<port>`, as `CONVEX_SITE_URL`. */
  url: string;
  /** The branding it answers while `ok`. */
  set(branding: PublicBranding): void;
  /**
   * Serves a PNG at `<branding path>/<path>`, such as `logo/<version>`, as
   * Convex's image routes do; null stops serving it.
   */
  setImage(path: string, bytes: ArrayBuffer | null): void;
  /**
   * `down` drops each connection, `slow` never answers, `invalid` answers a
   * body the strict public schema refuses, and `ok` answers the branding.
   */
  fail(mode: FakeSiteMode): void;
  /** Stops it, dropping any request it is holding. */
  close(): Promise<void>;
}

const IMAGES_PREFIX = `${PUBLIC_BRANDING_PATH}/`;
// A field the public allow-list never carries, so the Worker must refuse it.
const OFF_SCHEMA = { schemaVersion: 1, accent: "cobalt", website: "x" };

/**
 * Starts a fake Convex site on a free loopback port.
 *
 * @returns The site, answering `{ schemaVersion: 1, accent: "cobalt" }`
 *   (an install never branded) until {@link FakeConvexSite.set}.
 */
export async function startFakeConvexSite(): Promise<FakeConvexSite> {
  let branding: PublicBranding = { schemaVersion: 1, accent: "cobalt" };
  let mode: FakeSiteMode = "ok";
  const images = new Map<string, ArrayBuffer>();
  const sockets = new Set<Socket>();
  const server = createServer((request, response) => {
    if (mode === "down") return request.socket.destroy();
    if (mode === "slow") return;
    const image = images.get(request.url ?? "");
    if (image !== undefined) return answerImage(response, image);
    if (request.url !== PUBLIC_BRANDING_PATH)
      return answer(response, 404, { error: "Not found" });
    answer(response, 200, mode === "invalid" ? OFF_SCHEMA : branding);
  });
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  const port = await listen(server);
  return {
    url: `http://127.0.0.1:${port}`,
    set: (next) => void (branding = next),
    setImage: (path, bytes) => {
      if (bytes === null) images.delete(IMAGES_PREFIX + path);
      else images.set(IMAGES_PREFIX + path, bytes);
    },
    fail: (next) => void (mode = next),
    close: () => {
      for (const socket of sockets) socket.destroy();
      return new Promise((done) => server.close(() => done()));
    },
  };
}

function answer(response: ServerResponse, status: number, body: object) {
  response.writeHead(status, { "Content-Type": "application/json" });
  response.end(JSON.stringify(body));
}

function answerImage(response: ServerResponse, bytes: ArrayBuffer) {
  response.writeHead(200, { "Content-Type": "image/png" });
  response.end(Buffer.from(bytes));
}

function listen(server: ReturnType<typeof createServer>): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address === null || typeof address === "string")
        reject(new Error("The fake Convex site has no port."));
      else resolve(address.port);
    });
  });
}
