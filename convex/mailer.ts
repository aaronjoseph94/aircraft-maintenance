/**
 * Responsibility: The one email sender: Resend's API, its settings, the
 *   timeout, and counting what was sent and what failed.
 * Layer: Server. Used from actions only; it never reads the database.
 * Dependencies: the runtime's fetch, src/domain/emailSettings (EmailRefusal).
 *
 * A failed email never stops the rest, and the log names the user id, never
 * the address or the content.
 */
import type { EmailRefusal } from "../src/domain/emailSettings";

const EMAIL_TIMEOUT_MS = 15000;
const RESEND_URL = "https://api.resend.com/emails";

/** An email ready to send. */
export interface Email {
  subject: string;
  html: string;
  text: string;
}

/** What sending needs: a key, a From line and the site URL for links. */
export interface MailerSettings {
  apiKey: string;
  from: string;
  siteUrl: string | undefined;
}

/** A sender bound to one set of settings; see {@link createMailer}. */
export type Mailer = ReturnType<typeof createMailer>;

/**
 * The deployment's Resend variables: the fallback for an install that never
 * saved Email sending settings, read only by convex/emailSettings.ts. Alert
 * senders call its `loadMailerSettings`, never this.
 *
 * @returns RESEND_API_KEY, RESEND_FROM and SITE_URL; undefined until both
 *   Resend variables are set.
 */
export function mailerSettings(): MailerSettings | undefined {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.RESEND_FROM;
  if (!apiKey || !from) return undefined;
  return { apiKey, from, siteUrl: process.env.SITE_URL };
}

/**
 * A sender that counts its outcomes.
 *
 * @returns `send(to, email, failure, userId)`: true once the provider
 *   accepted the email, false after logging `failure` with the user id and
 *   the error; `counts` of both; and the site URL for links.
 */
export function createMailer({ apiKey, from, siteUrl }: MailerSettings) {
  const counts = { sent: 0, failed: 0 };
  const send = async (
    to: string,
    email: Email,
    failure: string,
    userId: string,
  ) => {
    try {
      await sendEmail(apiKey, from, to, email);
      counts.sent++;
      return true;
    } catch (error) {
      // One failed email must not stop the rest.
      counts.failed++;
      console.error(
        failure,
        userId,
        error instanceof Error ? error.message : "unknown error",
      );
      return false;
    }
  };
  return { counts, send, siteUrl };
}

/** Whether Resend took one email, and why not when it did not. */
export type SendOutcome =
  { accepted: true } | { accepted: false; refusal: EmailRefusal };

/**
 * Sends one email and reports Resend's answer instead of throwing, so a
 * settings test can word the refusal. Never logs the request or the answer.
 *
 * @param settings - The key and the From line.
 * @param to - The one recipient.
 * @returns `accepted` once Resend took it; else the HTTP status with
 *   Resend's error `name` when the body has one, or `unreachable` after a
 *   timeout or network failure.
 */
export async function sendOne(
  settings: Pick<MailerSettings, "apiKey" | "from">,
  to: string,
  email: Email,
): Promise<SendOutcome> {
  let response: Response;
  try {
    response = await postEmail(settings.apiKey, settings.from, to, email);
  } catch {
    // fetch rejects only when no answer came: a timeout, a network failure
    // or a redirect, which Resend never sends. All mean "not reached".
    return { accepted: false, refusal: { kind: "unreachable" } };
  }
  if (response.ok) return { accepted: true };
  const errorName = await readErrorName(response);
  const refusal: EmailRefusal = { kind: "http", status: response.status };
  return {
    accepted: false,
    refusal: errorName ? { ...refusal, errorName } : refusal,
  };
}

async function sendEmail(
  apiKey: string,
  from: string,
  to: string,
  email: Email,
) {
  const response = await postEmail(apiKey, from, to, email);
  if (!response.ok)
    throw new Error(
      `Email provider rejected the request (${response.status}).`,
    );
}

function postEmail(
  apiKey: string,
  from: string,
  to: string,
  email: Email,
): Promise<Response> {
  return fetch(RESEND_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from,
      to: [to],
      subject: email.subject,
      html: email.html,
      text: email.text,
    }),
    redirect: "error",
    signal: AbortSignal.timeout(EMAIL_TIMEOUT_MS),
  });
}

async function readErrorName(response: Response): Promise<string | undefined> {
  try {
    const body: unknown = await response.json();
    const named = typeof body === "object" && body !== null && "name" in body;
    return named && typeof body.name === "string" ? body.name : undefined;
  } catch {
    // A gateway's HTML error page is not JSON; the status alone words it.
    return undefined;
  }
}
