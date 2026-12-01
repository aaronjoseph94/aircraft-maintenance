/**
 * Responsibility: Sends browser errors, scrubbed and tagged with the install,
 *   to the Sentry DSN the install config names; without one, loads nothing.
 * Layer: Data. Browser start-up side effect; no rendering, no domain rules.
 * Dependencies: @sentry/react (on demand), ./errorScrub, src/domain
 *   (installConfig types, rejection), react-dom/client (types).
 *
 * Only error reports leave the device, at most ten made in a page load: no
 * sessions, client reports, performance data or replays
 * (docs/error-reports.md). The SDK is imported only on demand: its chunk is
 * not precached, so a static import would stop an offline start.
 */
import type { RootOptions } from "react-dom/client";
import type { BrowserOptions, ErrorEvent, EventHint } from "@sentry/react";
import type { InstallEnvironment } from "../domain/installConfig";
import { Rejection } from "../domain/rejection";
import { REFUSAL, scrubBreadcrumb, scrubEvent, scrubPath } from "./errorScrub";

type Sentry = typeof import("@sentry/react");
// @sentry/react re-exports no Integration type.
type Integration = ReturnType<Sentry["getDefaultIntegrations"]>[number];
type Reporter = Pick<Sentry, "captureException" | "reactErrorHandler">;
type RootErrorHandlers = Pick<RootOptions, "onUncaughtError" | "onCaughtError">;
type TransportFactory = NonNullable<BrowserOptions["transport"]>;
type Envelope = Parameters<ReturnType<TransportFactory>["send"]>[0];
// The offline transport reads its settings from transportOptions, which
// BrowserOptions types for the plain fetch transport only.
type OfflineTransportOptions = Parameters<
  ReturnType<Sentry["makeBrowserOfflineTransport"]>
>[0];

/** What the install config says about error reporting. */
export interface ErrorReportingSettings {
  /** The vendor's DSN; without it nothing is reported and no SDK loads. */
  dsn?: string;
  environment: InstallEnvironment;
  /** The install's Worker name, which tags every report. */
  installId?: string;
}

// Every error is sent: fleets are small and errors rare, so each one is worth
// having. MAX_EVENTS_PER_SESSION bounds the volume instead.
const ERROR_SAMPLE_RATE = 1;
// Counted per page load and per device: it limits how much one noisy device
// can send. Sentry's own failure reports count too (admitReportsOnly).
const MAX_EVENTS_PER_SESSION = 10;
const MAX_BREADCRUMBS = 30;
const UNKNOWN_INSTALL = "unknown";
// What scripts/releaseBuild.ts names a build made without a release id, whose
// source maps never reach Sentry.
const DEVELOPMENT_RELEASE = "development";
// BrowserSession sends a visit record that skips the scrubber. Sentry's own
// internal events skip beforeSend too, and would carry HttpContext's raw page
// address and CultureContext's locale and time zone.
const LEFT_OUT_INTEGRATIONS = new Set([
  "BrowserSession",
  "HttpContext",
  "CultureContext",
]);

let settings: ErrorReportingSettings | undefined;
let reporter: Promise<Reporter | undefined> | undefined;
let reportsMade = 0;

/**
 * Starts error reporting with the install config's settings. Settings apply
 * from the next start (ADR-0016), so the first call of a page load wins.
 * Reports made offline wait in IndexedDB, already scrubbed, and are sent when
 * the connection returns or at the next start online.
 *
 * @param given - The DSN, environment and install id of the install config,
 *   recorded at once, so the other functions follow them before Sentry loads.
 * @returns Resolves once Sentry is running, or at once without a DSN; never
 *   rejects (an SDK that fails to load leaves reporting off for the page load).
 */
export async function initErrorReporting(
  given: ErrorReportingSettings,
): Promise<void> {
  settings ??= given;
  await loadSentry();
}

/**
 * Whether this page load's install config names a DSN. Reporting can still be
 * off for the visit when the SDK cannot load (offline before its first use).
 */
export function errorReportingEnabled(): boolean {
  return !!settings?.dsn;
}

/**
 * The React root's error hooks, which send render errors to Sentry.
 *
 * @returns `onUncaughtError` and `onCaughtError` for `createRoot`, which
 *   replace React's console logging of those errors; no hooks when reporting
 *   is off, so React keeps logging them.
 */
export function reactErrorHandlers(): RootErrorHandlers {
  if (!errorReportingEnabled()) return {};
  const forward = (error: unknown, errorInfo: { componentStack?: string }) =>
    void loadSentry().then((sentry) =>
      sentry?.reactErrorHandler()(error, errorInfo),
    );
  return { onUncaughtError: forward, onCaughtError: forward };
}

/**
 * Sends an error that no React hook or global handler sees, such as a failed
 * service worker registration. Does nothing when reporting is off, which
 * includes before the install config is known.
 *
 * @param error - The thrown value, scrubbed before it is sent.
 */
export function captureError(error: unknown): void {
  void loadSentry().then((sentry) => sentry?.captureException(error));
}

function loadSentry(): Promise<Reporter | undefined> {
  const started = settings;
  const dsn = started?.dsn;
  if (!started || !dsn) return Promise.resolve(undefined);
  // Named exports only, so the bundle keeps what these use and leaves out the
  // SDK's replay and feedback code.
  reporter ??= import("@sentry/react").then(
    ({
      init,
      makeBrowserOfflineTransport,
      makeFetchTransport,
      captureException,
      reactErrorHandler,
    }) => {
      const transport = makeBrowserOfflineTransport(makeFetchTransport);
      init(sentryOptions(dsn, started, transport));
      return { captureException, reactErrorHandler };
    },
    (error: unknown) => {
      // The SDK chunk can be missing offline before the service worker cached
      // it; the app must run regardless, and the next start-up tries again.
      console.warn("Error reporting is off for this visit.", error);
      return undefined;
    },
  );
  return reporter;
}

function sentryOptions(
  dsn: string,
  { environment, installId }: ErrorReportingSettings,
  transport: TransportFactory,
): BrowserOptions {
  const transportOptions: Partial<OfflineTransportOptions> = {
    flushAtStartup: true,
  };
  return {
    dsn,
    environment,
    release: releaseId(),
    sampleRate: ERROR_SAMPLE_RATE,
    maxBreadcrumbs: MAX_BREADCRUMBS,
    initialScope: { tags: { installId: installId ?? UNKNOWN_INSTALL } },
    sendClientReports: false,
    // "always" would rewrite every failed fetch's message, which the app
    // shows people, as "Failed to fetch (<host>)".
    enhanceFetchErrorMessages: "report-only",
    integrations: (defaults) => [
      ...defaults.filter(({ name }) => !LEFT_OUT_INTEGRATIONS.has(name)),
      scrubbedRequestIntegration(),
    ],
    // Sentry 11 replaced sendDefaultPii with these settings, and their
    // defaults collect user details, the IP address, cookies, headers and
    // query strings. Only HttpContext, left out above, reads httpHeaders.
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: { request: { allow: ["User-Agent"] }, response: false },
      httpBodies: [],
      urlQueryParams: false,
    },
    transport: admitReportsOnly(transport),
    transportOptions,
    beforeBreadcrumb: scrubBreadcrumb,
    beforeSend: prepareReport,
  };
}

// vite.config.ts defines __RELEASE_ID__ for a build; Vitest does not.
function releaseId(): string | undefined {
  if (typeof __RELEASE_ID__ === "undefined") return undefined;
  return __RELEASE_ID__ === DEVELOPMENT_RELEASE ? undefined : __RELEASE_ID__;
}

// Sentry's own internal events still pass preprocessEvent, so this gives
// every event the page address already scrubbed; scrubEvent reads the page's
// origin from it.
function scrubbedRequestIntegration(): Integration {
  return {
    name: "ScrubbedRequest",
    preprocessEvent(event) {
      event.request = {
        url: scrubPath(location.href),
        headers: { "User-Agent": navigator.userAgent },
      };
    },
  };
}

// The transport spends the budget; dropping here once it is spent spares the
// scrub and the offline queue.
function prepareReport(event: ErrorEvent, hint: EventHint): ErrorEvent | null {
  if (reportsMade >= MAX_EVENTS_PER_SESSION) return null;
  const report = scrubEvent(event);
  if (hint.originalException instanceof Rejection) markRefusal(report);
  return report;
}

// A Rejection keeps Error's name, so scrubEvent sends its text as a fault's
// ([text]); only its class tells the vendor it was a refusal.
function markRefusal(report: ErrorEvent): void {
  for (const exception of report.exception?.values ?? [])
    exception.value = REFUSAL;
}

// Sentry's own failure reports skip beforeSend, so only here does every report
// count, and nothing but error reports leave whatever a later SDK sends by
// default. Wrapping the offline transport counts a report once, when it is
// made: a queued one is retried inside it.
function admitReportsOnly(makeTransport: TransportFactory): TransportFactory {
  return (options) => {
    const transport = makeTransport(options);
    return {
      ...transport,
      send: (envelope) =>
        admit(envelope) ? transport.send(envelope) : Promise.resolve({}),
    };
  };
}

// An envelope holding anything but error reports is dropped whole.
function admit([, items]: Envelope): boolean {
  const reports = items.length;
  if (reports === 0 || items.some(([item]) => item.type !== "event"))
    return false;
  if (reportsMade + reports > MAX_EVENTS_PER_SESSION) return false;
  reportsMade += reports;
  return true;
}
