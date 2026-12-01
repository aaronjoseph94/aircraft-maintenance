/**
 * Responsibility: The install's Worker: answers each request no static asset
 *   matched.
 * Layer: Config. wrangler's main module; Cloudflare runs it only for a
 *   request no file in dist/ matches that is not a page navigation.
 * Dependencies: src/cspSafeZod.ts, worker/assets.ts.
 *
 * Its only export is the default handler: Cloudflare reads the main module's
 * named exports as entrypoints.
 */
// First, because zod reads its jitless setting when a schema is created. Not
// a wrangler alias for "zod": esbuild would also rewrite the "zod/v4" import
// inside src/cspSafeZod.ts.
import "../src/cspSafeZod";
import { answerUnmatched } from "./assets";

/** The Worker module Cloudflare loads. */
export default { fetch: answerUnmatched };
