/**
 * Responsibility: Signs short-lived links to stored files and serves a file,
 *   or one byte range of it, while its link is unexpired and unaltered.
 * Layer: Server. The HTTP action behind /files/v1/<token> and the signer it
 *   trusts; who may receive a link is decided in convex/fileLinks.ts.
 * Dependencies: ./_generated, ./secrets, src/domain/fileLinks,
 *   src/domain/byteRanges.
 *
 * A link names its file, size, expiry and signing key, so serving it reads
 * no table; it cannot be revoked early, which its five-minute lifetime bounds
 * (docs/file-links.md). Every part of a ranged download carries the same
 * token, so each part is authorised exactly as the whole file is.
 */
import { httpAction, type ActionCtx } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { activeKeyId, fileLinkKey } from "./secrets";
import { FILE_LINK_TTL_MS, type FileLink } from "../src/domain/fileLinks";
import {
  contentRangeHeader,
  parseContentRange,
  parseRangeRequest,
  rangeRequestHeader,
  type ByteRange,
} from "../src/domain/byteRanges";

/** Where links are served, on the deployment's `.convex.site` origin. */
export const FILE_LINK_PATH = "/files/v1/";
const TOKEN_VERSION = "v1";
const EXPIRED = "This link has expired. Open the file again from the app.";
const GONE = "This file is no longer available.";
const TOO_LARGE =
  "This file is too large to send whole. Open it from the app, which downloads it in parts.";
const UNSATISFIABLE = "The requested part of this file does not exist.";
const UNREADABLE = "This file could not be read. Try again.";
// Convex sends at most 100 MiB of an HTTP action's response and silently
// drops the rest after the headers have gone, so the browser sees a broken
// body ("Failed to fetch"). A ranged part is capped at this size.
const MAX_RESPONSE_BYTES = 100 * 1024 * 1024;
// Types a browser shows without running anything; others are downloads, so
// nothing uploaded can run as a page on the deployment's origin.
const INLINE_TYPES = new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
]);

/**
 * What a link names: the stored file, its type, the name to save it as and
 * its size in bytes. Links issued before sizes were signed carry none and
 * are always served whole.
 */
export interface LinkedFile {
  storageId: Id<"_storage">;
  type: string;
  name: string;
  size?: number;
}

/**
 * Signs a link to a stored file. The caller must already have checked that
 * the reader may see it.
 *
 * @param file - The stored file, its type and the name to save it as.
 * @param issuedAt - When the link's {@link FILE_LINK_TTL_MS} starts (epoch ms).
 * @returns `<CONVEX_SITE_URL>/files/v1/v1.<keyId>.<payload>.<signature>`
 *   under the active credential key, and its expiry.
 * @throws {ConvexError} As fileLinkKey and activeKeyId, when the credential
 *   key is unset or malformed.
 * @throws {Error} "CONVEX_SITE_URL is not set." outside a deployment.
 */
export async function issueFileLink(
  file: LinkedFile,
  issuedAt: number,
): Promise<FileLink> {
  const expiresAt = issuedAt + FILE_LINK_TTL_MS;
  const keyId = activeKeyId();
  const payload: TokenPayload = {
    s: file.storageId,
    e: expiresAt,
    t: file.type,
    n: file.name,
    z: file.size,
  };
  const signed = `${TOKEN_VERSION}.${keyId}.${encodeJson(payload)}`;
  const signature = await crypto.subtle.sign(
    "HMAC",
    await fileLinkKey(keyId),
    new TextEncoder().encode(signed),
  );
  const token = `${signed}.${toBase64Url(new Uint8Array(signature))}`;
  return { url: siteUrl() + FILE_LINK_PATH + token, expiresAt };
}

/**
 * Serves the file a link names, or one byte range of it, while its signature
 * holds and it has not expired. Registered in convex/http.ts.
 *
 * @returns 200 with the whole file, or 206 with the one range a Range header
 *   asks for (at most 100 MiB, Content-Range readable by the page); several
 *   ranges or a malformed header get the whole file (RFC 9110 §14.2). Never
 *   cached and readable from any origin: inline under its name for PDF,
 *   JPEG, PNG and WebP, otherwise as a download. Refusals are plain text:
 *   403 "This link has expired. Open the file again from the app." for an
 *   expired, altered or foreign link (checked before any Range); 404 "This
 *   file is no longer available." for a deleted file; 413 for a whole file
 *   over 100 MiB; 416, with a Content-Range naming the file's size, for a
 *   range that starts past the end; 502 "This file could not be read. Try again." when
 *   storage does not return exactly the range asked for.
 */
export const serve = httpAction(async (ctx, request) => {
  const token = new URL(request.url).pathname.slice(FILE_LINK_PATH.length);
  const file = await verifyToken(token, Date.now());
  if (!file) return refusal(403, EXPIRED);
  if (file.size === undefined) return serveWhole(ctx, file);
  const range = parseRangeRequest(request.headers.get("Range"), file.size);
  if (range === "whole") return serveWhole(ctx, file);
  if (range === "unsatisfiable")
    return refusal(416, UNSATISFIABLE, {
      "Content-Range": `bytes */${file.size}`,
    });
  return servePart(ctx, file, range, file.size);
});

/**
 * Answers the browser's CORS preflight for a ranged file request, which some
 * browsers send before a GET with a Range header. Registered in
 * convex/http.ts.
 *
 * @returns 204 allowing GET with a Range header from any origin; it serves
 *   nothing, and the link's token is still checked on the GET itself.
 */
export const preflight = httpAction(
  async () =>
    new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET",
        "Access-Control-Allow-Headers": "Range",
        "Access-Control-Max-Age": "86400",
      },
    }),
);

async function serveWhole(ctx: ActionCtx, file: LinkedFile) {
  const blob = await ctx.storage.get(file.storageId);
  if (!blob) return refusal(404, GONE);
  if (blob.size > MAX_RESPONSE_BYTES) return refusal(413, TOO_LARGE);
  return new Response(blob, { headers: fileHeaders(file) });
}

// Storage serves ranges itself, so a part is read from its URL rather than by
// reading the blob up to the range. The URL is a lasting address to the file,
// so it never leaves the server and is never logged.
async function servePart(
  ctx: ActionCtx,
  file: LinkedFile,
  range: ByteRange,
  size: number,
) {
  const part = {
    start: range.start,
    end: Math.min(range.end, range.start + MAX_RESPONSE_BYTES - 1),
  };
  const url = await ctx.storage.getUrl(file.storageId);
  if (!url) return refusal(404, GONE);
  const stored = await fetchStoredPart(url, part);
  if (!stored || !isStoredPart(stored, part, size)) {
    await stored?.body?.cancel();
    return refusal(502, UNREADABLE);
  }
  return new Response(stored.body, {
    status: 206,
    headers: {
      ...fileHeaders(file),
      "Content-Range": contentRangeHeader(part, size),
      "Content-Length": String(part.end - part.start + 1),
    },
  });
}

async function fetchStoredPart(url: string, part: ByteRange) {
  try {
    return await fetch(url, { headers: { Range: rangeRequestHeader(part) } });
  } catch (error) {
    // A storage read that fails in transit becomes a readable 502, so the
    // app can say so. Only the error's class is logged: its message can
    // carry the storage URL.
    console.error(
      "File link: storage range read failed",
      part,
      errorName(error),
    );
    return undefined;
  }
}

// The part is checked against what was asked, so storage that ignores the
// range (or answers for another file) never reaches the reader.
function isStoredPart(stored: Response, part: ByteRange, size: number) {
  const received = parseContentRange(stored.headers.get("Content-Range"));
  return (
    stored.status === 206 &&
    received?.start === part.start &&
    received.end === part.end &&
    received.size === size
  );
}

function errorName(error: unknown) {
  return error instanceof Error ? error.name : typeof error;
}

/**
 * Signed into a link: storage id, expiry, content type, file name and size
 * (absent in links issued before sizes were signed).
 */
interface TokenPayload {
  s: string;
  e: number;
  t: string;
  n: string;
  z?: number;
}

// Null for any token this deployment did not sign, or whose lifetime has
// passed; the caller is never told which.
async function verifyToken(
  token: string,
  now: number,
): Promise<LinkedFile | null> {
  const [version, keyId, payload, signature, ...rest] = token.split(".");
  if (version !== TOKEN_VERSION || !signature || rest.length) return null;
  try {
    const valid = await crypto.subtle.verify(
      "HMAC",
      await fileLinkKey(keyId),
      fromBase64Url(signature),
      new TextEncoder().encode(`${version}.${keyId}.${payload}`),
    );
    return valid ? readPayload(payload, now) : null;
  } catch {
    // An unknown key id or a damaged token: not a link this deployment issued.
    return null;
  }
}

function readPayload(payload: string, now: number): LinkedFile | null {
  const value: unknown = JSON.parse(
    new TextDecoder().decode(fromBase64Url(payload)),
  );
  if (!isTokenPayload(value) || value.e <= now) return null;
  return {
    storageId: value.s as Id<"_storage">,
    type: value.t,
    name: value.n,
    size: value.z,
  };
}

function isTokenPayload(value: unknown): value is TokenPayload {
  const p = value as Partial<TokenPayload> | null;
  return (
    typeof p?.s === "string" &&
    typeof p.e === "number" &&
    typeof p.t === "string" &&
    typeof p.n === "string" &&
    (p.z === undefined || (Number.isSafeInteger(p.z) && p.z >= 0))
  );
}

function fileHeaders(file: LinkedFile): HeadersInit {
  const disposition = INLINE_TYPES.has(file.type) ? "inline" : "attachment";
  return {
    "Content-Type": file.type,
    "Content-Disposition": `${disposition}; filename*=UTF-8''${encodeFileName(file.name)}`,
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Accept-Ranges": "bytes",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Expose-Headers": "Content-Range",
  };
}

// Readable from any origin, so the app sees the status instead of a network
// error; it reveals nothing the token did not already.
function refusal(
  status: number,
  message: string,
  headers: Record<string, string> = {},
) {
  return new Response(message, {
    status,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": "*",
      ...headers,
    },
  });
}

// RFC 8187 leaves ' ( ) * out of a filename* value; encodeURIComponent keeps
// them.
function encodeFileName(name: string) {
  return encodeURIComponent(name).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function siteUrl(): string {
  const site = process.env.CONVEX_SITE_URL;
  if (!site) throw new Error("CONVEX_SITE_URL is not set.");
  return site;
}

function encodeJson(value: TokenPayload) {
  return toBase64Url(new TextEncoder().encode(JSON.stringify(value)));
}

function toBase64Url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function fromBase64Url(text: string) {
  const base64 = text.replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
}
