/**
 * Responsibility: The only network call Ask AI makes: one request to the
 *   provider's own host, with the caller's timeout and a size limit on what
 *   it reads back.
 * Layer: Server. Network helper for the adapters; no Convex functions.
 * Dependencies: convex/assistantAdapter.ts (the failure texts).
 *
 * The provider key rides in the request headers the adapter builds, so this
 * module is where it could be sent astray: the address must be https on the
 * API root's own host, a redirect is refused, and every failure is the same
 * generic text with no cause, so neither the key nor a provider's words can
 * reach an error. The host and path can come from an administrator ("Other"),
 * never from a person's question or a model's answer.
 */
import {
  ASSISTANT_REQUEST_TIMEOUT_MS,
  providerFailure,
} from "./assistantAdapter";

/** The largest answer read. A 4,096-token answer is a few kilobytes, so a
 * body this big is not an answer. */
export const MAX_PROVIDER_BODY_BYTES = 1_048_576;

/**
 * What a provider answered: a 2xx with its parsed body, or any other status
 * on its own. The body of an error status is never read, so a provider's own
 * words about a failure cannot travel further.
 */
export type ProviderReply =
  { ok: true; status: number; json: unknown } | { ok: false; status: number };

/** A fetch the Anthropic SDK can be given in place of the global one. */
export type PinnedFetch = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

/**
 * Sends one request to the provider and reads its JSON answer.
 *
 * @param root - The provider's API root: the only host the request may reach.
 * @param path - The address to call, relative to the root.
 * @param init - The method, headers (the key among them) and body.
 * @param signal - Aborts the request and the reading of the answer.
 * @returns The status, and the parsed body when the status is 2xx; any other
 *   status, a 3xx that was returned rather than refused included, is
 *   reported without a body.
 * @throws {ConvexError} "Ask AI could not reach its provider. Try again
 *   later." when the address is not https on the root's host, the request
 *   fails or is redirected, the answer outlasts the signal, or a 2xx body is
 *   over `MAX_PROVIDER_BODY_BYTES` or not JSON.
 */
export async function assistantFetch(
  root: string,
  path: string,
  init: RequestInit,
  signal: AbortSignal,
): Promise<ProviderReply> {
  const url = pinnedUrl(root, path);
  const response = await send(url, init, signal);
  if (!response.ok) {
    await discardBody(response);
    return { ok: false, status: response.status };
  }
  return { ok: true, status: response.status, json: await readJson(response) };
}

/**
 * A fetch for the Anthropic SDK that keeps every guard of `assistantFetch`.
 * Its answers carry only a status and, for a 2xx, the JSON body: provider
 * headers (which could set retry delays) and error text never reach the SDK.
 *
 * @param root - The provider's API root.
 * @returns A function the SDK calls in place of `fetch`.
 */
export function pinnedFetch(root: string): PinnedFetch {
  return async (input, init) => {
    const signal =
      init?.signal ?? AbortSignal.timeout(ASSISTANT_REQUEST_TIMEOUT_MS);
    const reply = await assistantFetch(
      root,
      addressOf(input),
      init ?? {},
      signal,
    );
    return new Response(reply.ok ? JSON.stringify(reply.json) : null, {
      status: reply.status,
      headers: { "content-type": "application/json" },
    });
  };
}

function addressOf(input: string | URL | Request): string {
  if (typeof input === "string") return input;
  return input instanceof URL ? input.href : input.url;
}

// Resolves `path` against the root and refuses anything that is not https on
// the root's own host: an absolute path or `//host` would otherwise replace it.
function pinnedUrl(root: string, path: string): URL {
  if (!URL.canParse(root)) throw providerFailure();
  const rootUrl = new URL(root.endsWith("/") ? root : `${root}/`);
  if (!URL.canParse(path, rootUrl)) throw providerFailure();
  const url = new URL(path, rootUrl);
  const pinned =
    url.protocol === "https:" &&
    url.host === rootUrl.host &&
    !url.username &&
    !url.password;
  if (!pinned) throw providerFailure();
  return url;
}

async function send(
  url: URL,
  init: RequestInit,
  signal: AbortSignal,
): Promise<Response> {
  try {
    // `redirect` comes after `init` so no caller can turn following back on:
    // a followed redirect would carry the key's header to a second address.
    return await fetch(url.href, { ...init, redirect: "error", signal });
  } catch {
    // A refused connection, a timeout or a redirect. The cause can name
    // internals of the host, so the person sees only the generic failure.
    throw providerFailure();
  }
}

// An error status says all it needs to in its code; its text is never read.
async function discardBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {
    // A body that already failed has nothing left to release.
  }
}

async function readJson(response: Response): Promise<unknown> {
  try {
    const text = await readUpTo(response, MAX_PROVIDER_BODY_BYTES);
    if (text !== undefined) return JSON.parse(text);
  } catch {
    // A body that broke off, outlasted the signal or is not JSON: one
    // failure, reported without its text.
  }
  throw providerFailure();
}

// The body as text, or undefined once it passes `maxBytes`; the rest is
// cancelled unread.
async function readUpTo(
  response: Response,
  maxBytes: number,
): Promise<string | undefined> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) return text + decoder.decode();
    size += chunk.value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      return undefined;
    }
    text += decoder.decode(chunk.value, { stream: true });
  }
}
