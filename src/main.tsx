/**
 * Responsibility: Boots the app from the install config, signs the user in to
 *   the live or demo workspace, and follows the config while the app runs.
 * Layer: UI. The browser entry point; the only module that makes the Convex
 *   client.
 * Dependencies: convex/react, convex/server, @convex-dev/auth/react, src/data,
 *   src/domain, src/App.tsx, src/components.
 *
 * The Convex client is made only after the loader returns, and the loader
 * stores a fetched config first whenever storage allows; so, storage
 * permitting, nothing is queued for a backend whose config the device never
 * stored.
 */
import { useEffect, useId, useMemo, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import {
  ConvexReactClient,
  useConvexAuth,
  useMutation,
  useQueries,
  useConvexConnectionState,
} from "convex/react";
import {
  getFunctionName,
  makeFunctionReference,
  type FunctionReference,
  type FunctionReturnType,
} from "convex/server";
import { ConvexAuthProvider, useAuthActions } from "@convex-dev/auth/react";
import { registerSW } from "virtual:pwa-register";
import { AirplaneTilt, ArrowRight } from "@phosphor-icons/react";
import { api } from "../convex/_generated/api";
import { guardNumberEntry } from "./components/numberEntry";
import { renewDemoAccess, useWorkspace, type Workspace } from "./data/store";
import { hasKeptManuals, removeAllKeptManuals } from "./data/deviceManuals";
import { clearSnapshot } from "./data/local";
import { warmPdfViewer } from "./data/pdfOffline";
import { pendingEntriesFile } from "./data/pendingEntries";
import { convexBackend } from "./data/backend";
import { releasePushDevice } from "./data/pushDevice";
import {
  captureError,
  initErrorReporting,
  reactErrorHandlers,
} from "./data/errorReporting";
import {
  outboxNamespaceOf,
  refreshInstallConfig,
  startInstallConfig,
  watchInstallConfig,
  type HeldConfig,
  type RefreshResult,
  type StartResult,
} from "./data/installConfig";
import {
  deviceClockBehind,
  offlineValid,
  OFFLINE_WINDOW,
} from "./domain/model";
import type { InstallConfig } from "./domain/installConfig";
import type { InstallProfile } from "./domain/installProfile";
import type { ClaimOutcome, SetupStatus } from "./domain/setupCode";
import {
  LEGAL_KINDS,
  LEGAL_PATHS,
  LEGAL_TITLES,
  type LegalKind,
  type PublishedLegalText,
} from "./domain/legalTexts";
import { AsyncForm, Field, download, errorText, value } from "./components/ui";
import { App } from "./App";
import "./styles/tokens.css";
import "./styles.css";
// After the global table and list rules, which the row highlight restyles.
import "./styles/rows.css";
import "./styles/screens/signin.css";
import { Wordmark, initTheme } from "./components/design";
import {
  chooseLiveScreen,
  keptCopyIsTheirs,
  type LiveSession,
} from "./components/liveScreen";
import { WorkspaceUnavailable } from "./components/WorkspaceUnavailable";
import {
  InstallSetupScreen,
  NoAdministratorNotice,
  type ClaimInput,
} from "./components/InstallSetupScreen";
import { ErrorBoundary, RenderFailure } from "./components/ErrorBoundary";
import { offerAppUpdate } from "./components/appUpdate";
import { useConfirmedSignOut } from "./components/SignOutConfirm";
import {
  applyInstallBranding,
  useInstallAppName,
  useInstallEnvironment,
  useInstallTitle,
} from "./components/installBranding";
import { LegalFootnoteLinks, LegalTextView } from "./components/LegalTextView";
import { StagingLabel } from "./components/StagingLabel";
import {
  offerInstallRestart,
  offerStartReport,
  withdrawInstallRestart,
} from "./components/InstallSettingsNotice";
initTheme();
// Convex Auth refuses a wrong email or password, and an account locked after
// too many tries (convex/auth.ts), with a plain Error that production hides as
// "Server Error". Those are by far the likeliest causes, so name them.
const SIGN_IN_FAILED =
  "Email or password is incorrect. After too many wrong tries, sign-in pauses for a while; your administrator can reset your password.";
const DEMO_SESSION_KEY = "mr-demo";
const DEVICE_NOT_CLEARED =
  "This device could not be fully cleared on sign-out.";
const ANSWER_NOT_APPLIED =
  "The server's latest answer could not be applied on this device.";
const SIGN_IN_NOT_REMOVED =
  "This browser would not let the app remove your sign-in, so you may still be signed in on this device. Close every window of this browser, or clear this site's data in the browser settings, before anyone else uses it.";
const RECORDS_NOT_REMOVED =
  "This browser would not let the app remove all of your records from this device, so the next person may see them. Close every window of this browser, or clear this site's data in the browser settings, before anyone else uses it.";
// Re-render on this beat so seven-day offline access also ends in an app left
// open, not only at the next reload.
const ACCESS_RECHECK_MS = 15_000;
const DAY_MS = 86_400_000;
// A backend's namespace is this and its address (outboxNamespaceOf), the
// address its sign-in is kept under (authStorageFor).
const LIVE_NAMESPACE_PREFIX = "live:";
// Where a customer claims its install before sign-in; the generator page and
// docs/install-setup.md send customers here.
const SETUP_PATH = "/setup";
// After a claim, sign-in may still fail (a dropped connection). The install
// is claimed by then, so the screen turns to sign-in, as a closed answer does.
const CLAIMED_SIGN_IN_FAILED: ClaimOutcome = { ok: false, reason: "closed" };
const SETUP_PROBLEMS: Record<SetupIssue, { heading: string; text: string }> = {
  offline: {
    heading: "Time to connect.",
    text: "Connect to the internet to finish setting up this device.",
  },
  invalid: {
    heading: "This install needs attention.",
    text: "This install is not set up correctly. Contact your administrator.",
  },
};

type AuthActions = ReturnType<typeof useAuthActions>;
type ClaimMutation = (input: ClaimInput) => Promise<ClaimOutcome>;
// The screens a signed-out visitor reaches by address.
type PublicScreen = "setup" | LegalKind;
type LegalAnswer = PublishedLegalText | null | undefined;
type LegalAnswers = Record<LegalKind, LegalAnswer | Error>;
type ArglessQuery = FunctionReference<"query", "public", Record<string, never>>;
type SetupIssue = Exclude<StartResult["status"], "ready">;
type ReadyStart = Extract<StartResult, { status: "ready" }>;
type AppRoot = ReturnType<typeof createRoot>;
interface LiveConnection {
  client: ConvexReactClient;
  authStorage: ReturnType<typeof authStorageFor>;
  namespace: string;
}
// What this window follows of the install config while it runs.
interface Following {
  held: HeldConfig;
  stopped: boolean;
  unwatch: () => void;
  onOnline: () => void;
  onVisible: () => void;
  /** The refresh running now, or the last one: the next waits for it. */
  refreshed: Promise<void>;
  /** A refresh waits for the running one: another adds nothing. */
  waiting: boolean;
  onChangedElsewhere: () => void;
}

// Loading and the set-up screens get a root of their own: the app's root, with
// its error hooks, starts only once the loader returns a config.
async function boot(element: HTMLElement): Promise<void> {
  const root = createRoot(element);
  // At once: a start can wait seconds on a count or on the server's check of
  // a backend change, and must never show an empty page meanwhile.
  root.render(<Loading />);
  const result = await startOrAskToConnect();
  if (result.status !== "ready") {
    const retry = () => {
      root.unmount();
      bootOrShowFailure(element);
    };
    root.render(<SetupProblem status={result.status} onRetry={retry} />);
    return;
  }
  root.unmount();
  startApp(element, result);
}
// Making the client or the app's root comes after loading unmounts, so a
// throw there would otherwise leave an empty page. startApp makes the app's
// root last, so the failure screen never replaces a running app.
function bootOrShowFailure(element: HTMLElement): void {
  boot(element).catch((error: unknown) => {
    reportProblem("Start-up failed.", error);
    createRoot(element).render(<FailureScreen />);
  });
}
// The loader settles every failure it knows; anything else still ends on
// Try again rather than an empty page, and is logged. No config names a DSN
// yet, so reporting it does nothing.
async function startOrAskToConnect(): Promise<StartResult> {
  try {
    return await startInstallConfig();
  } catch (error) {
    reportProblem("The install config could not be loaded.", error);
    return { status: "offline" };
  }
}
// The connection is made once, before the first render: the auth provider
// reads its tokens again whenever its client or storage object changes. The
// branding is the active copy's, never a waiting one's, and comes before the
// client, so a failure screen shown for the client is labelled too. Error
// reporting starts first, so a failure to make the client is reported; the
// app's root is made last (bootOrShowFailure).
function startApp(element: HTMLElement, start: ReadyStart): void {
  const { config } = start.held;
  void initErrorReporting({
    dsn: config.sentryDsn,
    environment: config.environment,
    installId: config.installId,
  });
  applyInstallBranding(config);
  forgetLeftBackend(start.left);
  const live = liveConnectionFor(config);
  offerStartReport(start).catch((error: unknown) =>
    reportProblem("The start's notices could not be shown.", error),
  );
  let root: AppRoot | undefined;
  const forgetStart = followInstallConfig(start.held, () =>
    root?.render(
      <SettingsChangedElsewhere onReload={() => window.location.reload()} />,
    ),
  );
  try {
    root = createRoot(element, reactErrorHandlers());
  } catch (error) {
    // The failure screen takes this start's place: a window that never
    // opened must not refresh or store a copy for the others.
    forgetStart();
    throw error;
  }
  root.render(
    <ErrorBoundary fallback={<FailureScreen />}>
      <Root config={config} live={live} />
    </ErrorBoundary>,
  );
}
// The server and other windows can change the install's settings while this
// window runs (ADR-0016): it refreshes at boot, whenever the connection
// returns and whenever the page is shown again, so a window left open on a
// steady connection still learns of a change; it stops once another window
// changed the stored copy.
function followInstallConfig(
  held: HeldConfig,
  onChangedElsewhere: () => void,
): () => void {
  const following: Following = {
    held,
    stopped: false,
    unwatch: noop,
    onOnline: () => refreshFollowing(following),
    onVisible: () => {
      if (document.visibilityState === "visible") refreshFollowing(following);
    },
    refreshed: Promise.resolve(),
    waiting: false,
    onChangedElsewhere,
  };
  watchFrom(following, held);
  window.addEventListener("online", following.onOnline);
  document.addEventListener("visibilitychange", following.onVisible);
  refreshFollowing(following);
  return () => unfollow(following);
}
// One refresh at a time, each from the copy the last one stored, and at most
// one waiting: a flapping connection fires online again and again, a page can
// be shown and hidden as quickly, and a refresh can wait REFRESH_TIMEOUT_MS on
// a hung network.
function refreshFollowing(following: Following): void {
  if (following.waiting) return;
  following.waiting = true;
  following.refreshed = following.refreshed
    .then(() => {
      following.waiting = false;
      return refreshOnce(following);
    })
    .catch((error: unknown) =>
      reportProblem("The install config could not be refreshed.", error),
    );
}
async function refreshOnce(following: Following): Promise<void> {
  if (following.stopped) return;
  const result = await refreshInstallConfig(following.held);
  if (!following.stopped) handleRefresh(following, result);
}
function handleRefresh(following: Following, result: RefreshResult): void {
  switch (result.status) {
    case "changed-elsewhere":
      return stopFollowing(following);
    case "live":
      followNewCopy(following, result.held);
      return withdrawInstallRestart();
    case "restart":
      followNewCopy(following, result.held);
      return offerInstallRestart(result);
    case "unchanged":
      return withdrawInstallRestart();
    // Fixed words: a report never carries the config's own values.
    case "invalid":
      return reportProblem(
        "The server's install config is not valid.",
        new Error(`/config.json is not valid: ${result.problem}`),
      );
    case "cannot-store":
      // Neither offered nor withdrawn: any notice shown still names the copy
      // that is stored, and the next refresh tries again.
      return reportProblem(
        "The install config could not be stored.",
        new Error("Install config: the waiting copy could not be stored"),
      );
    case "unreachable":
      return;
  }
}
// A new copy, stored by a refresh or by another window with only a new name
// or icons, applies at once; from then on only another copy is a change.
function followNewCopy(following: Following, held: HeldConfig): void {
  applyInstallBranding(held.config);
  watchFrom(following, held);
}
function watchFrom(following: Following, held: HeldConfig): void {
  following.unwatch();
  following.held = held;
  following.unwatch = watchInstallConfig(held, {
    onChangedElsewhere: () => stopFollowing(following),
    onLiveChange: (copy) => followNewCopy(following, copy),
  });
}
// Blocked, nothing more can be queued here and this window stops syncing:
// it runs on settings the device no longer holds.
function stopFollowing(following: Following): void {
  if (following.stopped) return;
  unfollow(following);
  useWorkspace.setState({ blocked: true });
  following.onChangedElsewhere();
}
function unfollow(following: Following): void {
  following.stopped = true;
  following.unwatch();
  window.removeEventListener("online", following.onOnline);
  document.removeEventListener("visibilitychange", following.onVisible);
}
// The earlier address reaches the same deployment (ADR-0016), so its sign-in
// still works there, and no sign-out on the new address reaches it: once the
// device moves, its sign-in, its copy of the records and its kept manuals go
// (everyone signs in again anyway). The outbox, photos, open flights and form
// drafts stay: they are people's unsent work, which the earlier-server report
// and its exports read. A failed removal is reported, not tried again. The
// demo's namespace is no backend's: the demo opens in it whenever offered.
function forgetLeftBackend(namespace: string | undefined): void {
  if (!namespace?.startsWith(LIVE_NAMESPACE_PREFIX)) return;
  try {
    authStorageFor(namespace.slice(LIVE_NAMESPACE_PREFIX.length)).removeAll();
  } catch (error) {
    reportProblem("The earlier server's sign-in could not be removed.", error);
  }
  // Not awaited: an IndexedDB open can wait behind another tab's upgrade, and
  // nothing in this start reads the namespace it left.
  clearSnapshot(namespace).catch((error: unknown) =>
    reportProblem("The earlier server's records could not be removed.", error),
  );
  removeAllKeptManuals(namespace).catch((error: unknown) =>
    reportProblem("The earlier server's manuals could not be removed.", error),
  );
}
// Both keys come from convexUrl, which the schema reduces to the backend's
// origin, so a URL written with a trailing slash keys the same outbox and
// sign-in (ADR-0016); the namespace is the one the loader counts.
function liveConnectionFor(config: InstallConfig): LiveConnection | null {
  if (config.convexUrl === undefined) return null;
  return {
    client: new ConvexReactClient(config.convexUrl),
    authStorage: authStorageFor(config.convexUrl),
    namespace: outboxNamespaceOf(config),
  };
}
function authStorageFor(convexUrl: string) {
  const prefix = "mr-auth:" + convexUrl + ":";
  return {
    getItem: (key: string) => localStorage.getItem(prefix + key),
    setItem: (key: string, val: string) =>
      localStorage.setItem(prefix + key, val),
    removeItem: (key: string) => localStorage.removeItem(prefix + key),
    removeAll() {
      for (const key of Object.keys(localStorage))
        if (key.startsWith(prefix)) localStorage.removeItem(key);
    },
  };
}
function Root({
  config,
  live,
}: {
  config: InstallConfig;
  live: LiveConnection | null;
}) {
  const demoOffered = config.demo !== "off";
  const [demo, setDemo] = useState(
    config.demo === "only" ||
      (demoOffered && sessionStorage.getItem(DEMO_SESSION_KEY) === "true"),
  );
  const selectDemo = () => {
    sessionStorage.setItem(DEMO_SESSION_KEY, "true");
    setDemo(true);
  };
  if (demo) return <DemoRoot onExit={exitDemo} />;
  if (live)
    return (
      <ConvexAuthProvider client={live.client} storage={live.authStorage}>
        <LiveRoot live={live} onDemo={demoOffered ? selectDemo : undefined} />
      </ConvexAuthProvider>
    );
  // Without a backend the demo is offered: the schema refuses "off" without a
  // convexUrl (CONVEX_URL_REQUIRED).
  return <SetupWelcome onDemo={selectDemo} />;
}
function exitDemo() {
  sessionStorage.removeItem(DEMO_SESSION_KEY);
  // Signing out of the demo clears the device as signing out of a connected
  // workspace does; the demo's own fictional records stay.
  void useWorkspace
    .getState()
    .signOutLocal()
    .catch((error: unknown) => reportProblem(DEVICE_NOT_CLEARED, error))
    .finally(() => window.location.assign("/"));
}
function SetupProblem({
  status,
  onRetry,
}: {
  status: SetupIssue;
  onRetry: () => void;
}) {
  const { heading, text } = SETUP_PROBLEMS[status];
  return (
    <Welcome>
      <h1>{heading}</h1>
      <p role="alert">{text}</p>
      <button className="button primary" onClick={onRetry}>
        Try again
      </button>
    </Welcome>
  );
}
// The window stopped following (stopFollowing): it neither queues nor syncs
// until it reloads, and a reload starts it on the stored copy.
function SettingsChangedElsewhere({ onReload }: { onReload: () => void }) {
  return (
    <Welcome>
      <h1>Settings changed in another window.</h1>
      <p role="alert">Reload to keep working with the new settings.</p>
      <p>
        Until then this window doesn&apos;t sync. Entries waiting on this device
        are kept.
      </p>
      <button className="button primary" onClick={onReload}>
        Reload now
      </button>
    </Welcome>
  );
}
function SetupWelcome({ onDemo }: { onDemo: () => void }) {
  return (
    <Welcome>
      <h1>
        Your aircraft records
        <br />
        start here.
      </h1>
      <p>
        Flight records, aircraft status, and your maintenance team. Together in
        one workspace.
      </p>
      <div className="setup-box">
        <strong>Connect your Convex backend</strong>
        <p>
          Run <code>npm run dev:backend</code>, then follow the setup steps in
          README.md to create your administrator account.
        </p>
      </div>
      <button className="button primary" onClick={onDemo}>
        Explore the local demo <ArrowRight size={18} aria-hidden="true" />
      </button>
      <p className="welcome-footnote">
        Fictional data · Saved only in this browser
      </p>
    </Welcome>
  );
}
function useConnection(demo: boolean) {
  useEffect(() => {
    const update = () =>
      useWorkspace
        .getState()
        .setConnection(navigator.onLine, demo && navigator.onLine);
    // The connection may have changed while start-up loaded the install
    // config: after the store read it, before these listeners existed. Only
    // the flag: a flush now could still run on the workspace this replaces.
    useWorkspace.setState({ online: navigator.onLine });
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, [demo]);
}
function DemoRoot({ onExit }: { onExit: () => void }) {
  const { ready, snapshot, initialize } = useWorkspace();
  const exit = useConfirmedSignOut(onExit);
  useConnection(true);
  useEffect(() => {
    void initialize("demo", true);
  }, [initialize]);
  useEffect(() => {
    if (ready) void useWorkspace.getState().flush();
  }, [ready]);
  if (!ready) return <Loading />;
  if (!snapshot)
    return (
      <Welcome>
        <h1>Storage unavailable</h1>
        <p>Enable persistent browser storage and reload to use the demo.</p>
      </Welcome>
    );
  return (
    <>
      <AccessGate onExit={exit.request}>
        <App onExit={exit.request} />
      </AccessGate>
      {exit.dialog}
    </>
  );
}
function LiveRoot({
  live,
  onDemo,
}: {
  live: LiveConnection;
  onDemo?: () => void;
}) {
  const { signOut } = useAuthActions();
  const [openKeptCopy, setOpenKeptCopy] = useState(false);
  const session = useLiveSession(live.client, live.namespace);
  const screen = chooseLiveScreen(session, openKeptCopy);
  const exit = useConfirmedSignOut(() => void signOutOfLive(signOut, live));
  useLeavePublicPath(screen === "workspace");
  if (screen === "loading") return <Loading />;
  if (screen === "unavailable")
    return (
      <Welcome>
        <WorkspaceUnavailable
          keptCopySyncedAt={
            keptCopyIsTheirs(session) ? session.snapshot?.syncedAt : undefined
          }
          userId={session.signedInUserId}
          onRetry={() => window.location.reload()}
          onOpenKeptCopy={() => setOpenKeptCopy(true)}
          onSignOut={exit.request}
        />
        {exit.dialog}
      </Welcome>
    );
  if (screen === "workspace")
    return (
      <>
        <AccessGate onExit={exit.request}>
          <App onExit={exit.request} />
        </AccessGate>
        {exit.dialog}
      </>
    );
  return <SignedOutRoute onDemo={onDemo} />;
}
// A member signed in at /setup (a bookmark, or a claim that just signed in)
// works at "/", so a reload does not reopen that screen; /privacy and /terms
// are the app's pages too, so they stay. Each replace here keeps
// history.state, where the router keeps its entry keys.
function useLeavePublicPath(signedIn: boolean) {
  useEffect(() => {
    if (signedIn && publicScreenOf(window.location.pathname) === "setup")
      window.history.replaceState(window.history.state, "", "/");
  }, [signedIn]);
}
function publicScreenOf(pathname: string): PublicScreen | null {
  if (pathname === SETUP_PATH) return "setup";
  return LEGAL_KINDS.find((kind) => LEGAL_PATHS[kind] === pathname) ?? null;
}
// The address picks the screen at first; after that, component state does,
// with the address kept in step for a reload and the Back button.
function SignedOutRoute({ onDemo }: { onDemo?: () => void }) {
  const [screen, setScreen] = useState(() =>
    publicScreenOf(window.location.pathname),
  );
  const [email, setEmail] = useState("");
  const outcome = useQueryOutcome(api.setupCode.status, true);
  const status = outcome instanceof Error ? undefined : outcome;
  const legal = usePublishedLegalTexts();
  const legalLinks = <LegalFootnoteLinks published={publishedOf(legal)} />;
  useFollowBackButton(setScreen);
  if (screen === "privacyNotice" || screen === "termsOfUse")
    return <LegalRoute kind={screen} text={legal[screen]} />;
  if (screen === "setup")
    return (
      <SetupRoute
        status={status}
        footnote={legalLinks}
        onSignIn={(typed) => {
          window.history.replaceState(window.history.state, "", "/");
          setEmail(typed);
          setScreen(null);
        }}
      />
    );
  return (
    <SignIn
      onDemo={onDemo}
      defaultEmail={email}
      setupStatus={status}
      legalLinks={legalLinks}
      onSetUp={() => {
        window.history.pushState(null, "", SETUP_PATH);
        setScreen("setup");
      }}
    />
  );
}
function useFollowBackButton(show: (screen: PublicScreen | null) => void) {
  useEffect(() => {
    const follow = () => show(publicScreenOf(window.location.pathname));
    window.addEventListener("popstate", follow);
    return () => window.removeEventListener("popstate", follow);
  }, [show]);
}
function SetupRoute({
  status,
  footnote,
  onSignIn,
}: {
  status: SetupStatus | undefined;
  footnote: ReactNode;
  onSignIn: (email: string) => void;
}) {
  const { signIn } = useAuthActions();
  const claim = useMutation(api.setupCode.claim);
  const { online } = useWorkspace();
  return (
    <Welcome>
      <InstallSetupScreen
        status={status}
        online={online}
        onClaim={(input) => claimAndSignIn(claim, signIn, input)}
        onSignIn={onSignIn}
        footnote={footnote}
      />
    </Welcome>
  );
}
// Before sign-in the install's own name stands for the organization, which
// only signed-in members can read. The back link reloads at "/", as the
// footnote links reload here.
// A failed public query is not asked again by itself; a reload asks afresh.
function LegalRoute({
  kind,
  text,
}: {
  kind: LegalKind;
  text: LegalAnswer | Error;
}) {
  const { online } = useWorkspace();
  const name = useInstallAppName();
  const failed = text instanceof Error;
  return (
    <Welcome title={LEGAL_TITLES[kind]}>
      <LegalTextView
        kind={kind}
        text={failed ? undefined : text}
        organizationName={name}
        online={online}
        failure={failed ? { retry: reloadPage } : undefined}
      />
      <p className="welcome-footnote">
        <a href="/" className="legal-link">
          Back to sign-in
        </a>
      </p>
    </Welcome>
  );
}
function reloadPage() {
  window.location.reload();
}
// Both texts are asked for on every signed-out screen, so sign-in and setup
// can link the published ones. A failed answer links nothing.
function usePublishedLegalTexts(): LegalAnswers {
  const request = useMemo(
    () =>
      Object.fromEntries(
        LEGAL_KINDS.map((kind) => [
          kind,
          { query: api.legalTexts.published, args: { kind } },
        ]),
      ),
    [],
  );
  const answers: Record<string, LegalAnswer | Error> = useQueries(request);
  return {
    privacyNotice: answers.privacyNotice,
    termsOfUse: answers.termsOfUse,
  };
}
function publishedOf(legal: LegalAnswers): Record<LegalKind, boolean> {
  const published = (answer: LegalAnswer | Error) =>
    !!answer && !(answer instanceof Error);
  return {
    privacyNotice: published(legal.privacyNotice),
    termsOfUse: published(legal.termsOfUse),
  };
}
// The address changes only after sign-in, and never carries the code.
async function claimAndSignIn(
  claim: ClaimMutation,
  signIn: AuthActions["signIn"],
  input: ClaimInput,
): Promise<ClaimOutcome> {
  const result = await claim(input);
  if (!result.ok) return result;
  try {
    const { email, password } = input;
    await signIn("password", { email, password, flow: "signIn" });
  } catch (error) {
    captureError(error);
    return CLAIMED_SIGN_IN_FAILED;
  }
  window.history.replaceState(window.history.state, "", "/");
  return result;
}
function useLiveSession(
  client: ConvexReactClient,
  namespace: string,
): LiveSession {
  const { isLoading, isAuthenticated } = useConvexAuth();
  const connection = useConvexConnectionState();
  const { ready, snapshot, initialize, receive, receiveProfile, online } =
    useWorkspace();
  const outcome = useQueryOutcome(api.operations.snapshot, isAuthenticated);
  const profile = useQueryOutcome(api.installProfile.get, isAuthenticated);
  const failure = outcome instanceof Error ? outcome : undefined;
  const result = outcome instanceof Error ? undefined : outcome;
  const signedIn = useQueryOutcome(api.operations.signedInUser, !!failure);
  useEffect(() => {
    useWorkspace.setState({ backend: convexBackend(client) });
    void initialize(namespace, false);
  }, [initialize, client, namespace]);
  const session = {
    ready,
    snapshot,
    online,
    socket: connection.isWebSocketConnected,
    isLoading,
    isAuthenticated,
    result,
    failure,
    signedInUserId: signedIn instanceof Error ? undefined : signedIn,
  };
  useReportConnection(session);
  useReceiveSnapshot(session, receive);
  const kept = snapshot?.installProfile;
  useReceiveProfile(profile, ready && kept !== profile, receiveProfile);
  useConnection(false);
  return session;
}
// useQuery throws a failed query into render, which left a blank page that a
// reload could not clear; useQueries hands the Error back instead. Memoized
// by name, as useQuery is: each `api.x.y` access is a new reference.
function useQueryOutcome<Query extends ArglessQuery>(
  query: Query,
  enabled: boolean,
): FunctionReturnType<Query> | Error | undefined {
  const name = getFunctionName(query);
  const queries = useMemo(() => {
    const request: Parameters<typeof useQueries>[0] = {};
    if (enabled)
      request.outcome = { query: makeFunctionReference(name), args: {} };
    return request;
  }, [name, enabled]);
  return useQueries(queries).outcome;
}
function useReportConnection(session: LiveSession) {
  const { online, isAuthenticated, socket, ready, result } = session;
  useEffect(() => {
    if (!ready) return;
    useWorkspace
      .getState()
      .setConnection(online, isAuthenticated && socket && !!result);
  }, [online, isAuthenticated, socket, ready, result]);
}
// A sign-out clears the device cache only once sign-in has settled on a
// working connection; offline, the cached snapshot keeps its seven-day access.
function useReceiveSnapshot(
  session: LiveSession,
  receive: Workspace["receive"],
) {
  const { result, isAuthenticated, isLoading, online, socket, ready } = session;
  useEffect(() => {
    const handOver = (snapshot: Parameters<Workspace["receive"]>[0]) =>
      void receive(snapshot).catch((error: unknown) =>
        reportProblem(ANSWER_NOT_APPLIED, error),
      );
    if (!ready) return;
    if (result !== undefined && isAuthenticated) handOver(result);
    else if (!isLoading && !isAuthenticated && online && socket) handOver(null);
  }, [result, isAuthenticated, isLoading, online, socket, ready, receive]);
}
// The profile is kept in the snapshot's device copy, so it is handed over
// once that copy is open, and again whenever the snapshot shown does not
// hold that very answer: a session's end forgets the profile while the query
// may keep its answer, and the next session's snapshot must not fall back to
// the defaults. Without an answer (still loading, no active session, a
// failed read) the device keeps the profile it has: the app must open
// without it, as it does offline, and each setting's reader falls back to
// its default.
function useReceiveProfile(
  profile: InstallProfile | Error | null | undefined,
  wanted: boolean,
  receiveProfile: Workspace["receiveProfile"],
) {
  useEffect(() => {
    if (!wanted || !profile || profile instanceof Error) return;
    void receiveProfile(profile);
  }, [profile, wanted, receiveProfile]);
}
async function signOutOfLive(
  signOut: AuthActions["signOut"],
  live: LiveConnection,
) {
  const { backend } = useWorkspace.getState();
  // While the session lasts, so the next person on this device never sees
  // the previous member's alerts (ADR-0012). A browser that cannot
  // unsubscribe must not keep anyone signed in; the failure is reported.
  if (backend) await releasePushDevice(backend).catch(captureError);
  // Whatever the device fails to clear, the sign-in below must still go.
  const deviceCleared = await clearDevice();
  // Offline the server can't be told; removing the stored tokens is what
  // signs this device out.
  const signInRemoved = removeSignIn(live);
  // Ending the server session also stops a token left behind from
  // refreshing; tokens already gone sign the device out without it.
  if (navigator.onLine) await endServerSession(signOut);
  // One alert: the sign-in left behind is the worse case, and the same
  // remedy clears the records too.
  if (!signInRemoved) window.alert(SIGN_IN_NOT_REMOVED);
  else if (!deviceCleared) window.alert(RECORDS_NOT_REMOVED);
  window.location.reload();
}
// False, reported, when part of the device could not be cleared: offline,
// the reload would open the kept copy for the next person, so the user must
// be told.
async function clearDevice(): Promise<boolean> {
  try {
    await useWorkspace.getState().signOutLocal();
    return true;
  } catch (error) {
    reportProblem(DEVICE_NOT_CLEARED, error);
    return false;
  }
}
async function endServerSession(signOut: AuthActions["signOut"]) {
  try {
    await signOut();
  } catch (error) {
    reportProblem("The server session could not be ended.", error);
  }
}
// False, reported, when storage refuses: the caller must then tell the user,
// since a reload alone would open the workspace for them again.
function removeSignIn(live: LiveConnection): boolean {
  try {
    live.authStorage.removeAll();
    return true;
  } catch (error) {
    reportProblem("This device's sign-in could not be removed.", error);
    return false;
  }
}
// While the install has no administrator, nobody can sign in yet: the notice
// replaces the form.
function SignIn({
  onDemo,
  defaultEmail,
  setupStatus,
  legalLinks,
  onSetUp,
}: {
  onDemo?: () => void;
  defaultEmail: string;
  setupStatus: SetupStatus | undefined;
  legalLinks: ReactNode;
  onSetUp: () => void;
}) {
  const noAdministrator = setupStatus === "open" || setupStatus === "waiting";
  return (
    <Welcome>
      <h1>Welcome back.</h1>
      <p>Sign in to your aircraft operations workspace.</p>
      {noAdministrator ? (
        <NoAdministratorNotice status={setupStatus} onSetUp={onSetUp} />
      ) : (
        <SignInForm defaultEmail={defaultEmail} />
      )}
      {onDemo && (
        <>
          <p className="welcome-divider">or</p>
          <button className="button" onClick={onDemo}>
            <AirplaneTilt size={18} aria-hidden="true" /> Explore the local demo
          </button>
        </>
      )}
      <p className="welcome-footnote">
        Accounts are created by your administrator. No public signup.
      </p>
      {legalLinks}
    </Welcome>
  );
}
function SignInForm({ defaultEmail }: { defaultEmail: string }) {
  const { signIn } = useAuthActions();
  const { online } = useWorkspace();
  return (
    <>
      <AsyncForm
        submitLabel="Sign in"
        disabled={!online}
        onSubmit={(data) => signInWithPassword(signIn, data)}
      >
        <Field label="Email">
          <input
            name="email"
            type="email"
            autoComplete="username"
            defaultValue={defaultEmail}
            required
          />
        </Field>
        <PasswordField />
      </AsyncForm>
      {!online && (
        <p className="callout">
          Connect to sign in for the first time on this device.
        </p>
      )}
    </>
  );
}
async function signInWithPassword(
  signIn: AuthActions["signIn"],
  data: FormData,
) {
  try {
    await signIn("password", {
      email: value(data, "email"),
      password: String(data.get("password") ?? ""),
      flow: "signIn",
    });
  } catch (error) {
    throw new Error(errorText(error, SIGN_IN_FAILED));
  }
}
function AccessGate({
  children,
  onExit,
}: {
  children: React.ReactNode;
  onExit: () => void;
}) {
  const { snapshot } = useWorkspace();
  const [, setTick] = useState(0);
  useEffect(() => {
    const id = setInterval(
      () => setTick((tick) => tick + 1),
      ACCESS_RECHECK_MS,
    );
    return () => clearInterval(id);
  }, []);
  if (!snapshot || !offlineValid(snapshot))
    return <AccessExpired onExit={onExit} />;
  return children;
}
function AccessExpired({ onExit }: { onExit: () => void }) {
  const { snapshot, queue, demo, online } = useWorkspace();
  return (
    <Welcome>
      <h1>Time to reconnect.</h1>
      <ExpiredReason clockBehind={!!snapshot && deviceClockBehind(snapshot)} />
      <button className="button primary" onClick={onExit}>
        Return to sign in
      </button>
      {demo && online && (
        <button
          className="button"
          onClick={() => {
            if (snapshot) void renewDemoAccess();
          }}
        >
          Renew demo access
        </button>
      )}
      {snapshot && (
        <button
          className="text-button"
          onClick={() => exportPendingEntries(queue, snapshot.user.id)}
        >
          Export my pending entries
        </button>
      )}
      <small>
        Offline access lasts {OFFLINE_WINDOW / DAY_MS} days from authentication.
      </small>
    </Welcome>
  );
}
function ExpiredReason({ clockBehind }: { clockBehind: boolean }) {
  if (clockBehind)
    return (
      <p>
        This device&apos;s clock is behind the time you signed in. Set the date
        and time to update automatically, then reopen the app. Pending entries
        are preserved.
      </p>
    );
  return (
    <p>
      Your seven-day offline access has expired. Pending entries are preserved.
      Sign in again to continue.
    </p>
  );
}
function exportPendingEntries(queue: Workspace["queue"], userId: string) {
  const file = pendingEntriesFile(queue, userId);
  download(file.name, file.text);
}
// Accounts are managed by administrators and there is no self-service reset
// (ADR-0002): "Forgot?" only explains whom to ask; it makes no request.
function PasswordField() {
  const id = useId();
  const [forgot, setForgot] = useState(false);
  return (
    <div className="field">
      <div className="welcome-label-row">
        <label htmlFor={id}>Password</label>
        <button
          type="button"
          className="forgot-link"
          aria-expanded={forgot}
          aria-controls={id + "-forgot"}
          onClick={() => setForgot((v) => !v)}
        >
          Forgot?
        </button>
      </div>
      <input
        id={id}
        name="password"
        type="password"
        autoComplete="current-password"
        required
      />
      <p className="forgot-help" id={id + "-forgot"} hidden={!forgot}>
        Ask your administrator to reset your password.
      </p>
    </div>
  );
}
// The staging label comes first, so a screen reader meets it before the
// screen's heading.
function Welcome({
  title,
  children,
}: {
  title?: string;
  children: React.ReactNode;
}) {
  useInstallTitle(title);
  const name = useInstallAppName();
  const environment = useInstallEnvironment();
  return (
    <div className="welcome">
      <main className="welcome-card">
        <StagingLabel environment={environment} />
        <Wordmark size="lg" name={name} />
        {children}
      </main>
    </div>
  );
}
function FailureScreen() {
  return (
    <Welcome>
      <RenderFailure />
    </Welcome>
  );
}
// Without a DSN (development, the browser tests), or before the install config
// names one, nothing is reported, and the console is the only trace.
function reportProblem(message: string, error: unknown): void {
  console.error(message, error);
  captureError(error);
}
function noop() {}
function Loading() {
  return (
    <div className="loading" role="status">
      <AirplaneTilt size={32} aria-hidden="true" />
      <p>Opening your workspace…</p>
    </div>
  );
}
const applyUpdate = registerSW({
  onRegisteredSW() {
    // An update gives the PDF viewer files new addresses: cache them again
    // while online so kept manuals keep opening offline.
    if (navigator.onLine)
      void hasKeptManuals().then((kept) => {
        if (kept) void warmPdfViewer();
      });
  },
  // Notices show only inside an open workspace, where the user has already
  // signed in (or opened the demo) and their aircraft are on the device. The
  // notice is the cue a pilot on a phone can see before losing signal; the
  // flag keeps "Ready offline" in the connection icon's label afterwards.
  onOfflineReady() {
    useWorkspace.setState({
      offlineReady: true,
      notice: "App installed for offline use.",
    });
  },
  onNeedRefresh() {
    offerAppUpdate(applyUpdate);
  },
  // Registration starts at load, often before the install config names a
  // DSN, when only the console keeps the trace.
  onRegisterError(error: unknown) {
    reportProblem("The service worker could not be registered.", error);
  },
});
guardNumberEntry(document);
bootOrShowFailure(document.getElementById("root")!);
