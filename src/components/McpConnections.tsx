/**
 * Responsibility: The AI tool connections (MCP) blocks of Settings → AI: a
 *   person's own tokens (create, shown once, revoke), and the system
 *   administrator's "Allow MCP connections" switch.
 * Layer: UI. React components; the server decides who may do what, so a
 *   hidden control is never the permission.
 * Dependencies: react, @phosphor-icons/react, src/data (store, errors),
 *   src/domain/mcpTokens, ./design, ./SettingsBlock, ./demoNotice, ./ui.
 *
 * A new token is held in component state only and dropped when its panel
 * closes: it never reaches the store, device storage or the address (ADR-0025).
 */
import { useEffect, useId, useRef, useState, type RefObject } from "react";
import { WifiSlash } from "@phosphor-icons/react";
import { errorText } from "../data/errors";
import { useWorkspace } from "../data/store";
import {
  MCP_NEEDS_LIVE_ACCOUNT,
  MCP_OFF_MESSAGE,
  MCP_PROGRAM_SCOPE_NOTE,
  MCP_TOKEN_LIFETIME_DAYS,
  MCP_TOKEN_NAME_MAX,
  type CreatedMcpToken,
  type McpConnections,
  type McpTokenSummary,
} from "../domain/mcpTokens";
import { DEMO_KEYS_UNAVAILABLE } from "./demoNotice";
import { StatusPill, Switch } from "./design";
import { Block, settingsDateTime } from "./SettingsBlock";
import { AsyncForm, Field } from "./ui";

const TITLE = "AI tool connections (MCP)";
const INTRO = `Let an AI tool read your records, read only. See Connecting an AI tool in the user guide. ${MCP_PROGRAM_SCOPE_NOTE}`;
const SWITCH_TEXT =
  "Lets people connect their own AI tools to read their records. Each tool gets a token that works like its owner.";
const OFF_TEXT = `${MCP_OFF_MESSAGE} A system administrator can turn them on under Settings → AI.`;
const ENDPOINT_UNAVAILABLE =
  "This deployment cannot say its endpoint address. Ask a system administrator.";
const COPY_NOTICE = "Copy this token now. It is not shown again.";

/**
 * The person's own AI tool connections: the endpoint address, a token form,
 * the token just made (shown once) and their tokens with Revoke. The demo
 * explains that connections need a real account instead.
 *
 * @returns The block, inside Settings → AI.
 */
export function McpConnectionsBlock() {
  const demo = useWorkspace((x) => x.demo);
  if (demo)
    return (
      <Block
        id="ai-tool-connections"
        title={TITLE}
        description={MCP_NEEDS_LIVE_ACCOUNT}
      />
    );
  return <LiveConnections />;
}

/**
 * The system administrator's switch for AI tool connections, off by default.
 * Turning it off stops every token at its next request.
 *
 * @returns The block for a system administrator; nothing for anyone else.
 */
export function McpSwitchBlock() {
  const isAdmin = useWorkspace((x) => x.snapshot?.user.isAdmin);
  if (!isAdmin) return null;
  return <SwitchRow />;
}

function LiveConnections() {
  const backend = useWorkspace((x) => x.backend);
  const live = useWorkspace((x) => x.online && x.connected);
  const { loaded, error, reload } = useConnections();
  const token = useCreatedToken(reload);
  const revoke = async (id: string) => {
    await backend!.revokeMcpToken(id);
    reload();
  };
  return (
    <Block id="ai-tool-connections" title={TITLE} description={INTRO}>
      {token.created && (
        <CreatedToken created={token.created} onDone={token.onDone} />
      )}
      {error && <p className="set-hint">{error}</p>}
      {!loaded && !error && (
        <p className="set-hint">
          {live ? "Loading your tokens…" : "Reconnect to see your tokens."}
        </p>
      )}
      {loaded && (
        <ConnectionsBody
          data={loaded.data}
          now={loaded.at}
          live={live}
          nameField={token.nameField}
          onCreated={token.onCreated}
          onRevoke={revoke}
        />
      )}
    </Block>
  );
}

// The token just made, in state only, and the field focus goes back to when
// the person is done: the panel that held it is about to go, and the form's
// first field is where their next step starts.
function useCreatedToken(reload: () => void) {
  const [created, setCreated] = useState<CreatedMcpToken>();
  const nameField = useRef<HTMLInputElement>(null);
  const onCreated = (next: CreatedMcpToken) => {
    setCreated(next);
    reload();
  };
  const onDone = () => {
    setCreated(undefined);
    nameField.current?.focus();
  };
  return { created, nameField, onCreated, onDone };
}

function ConnectionsBody({
  data,
  now,
  live,
  nameField,
  onCreated,
  onRevoke,
}: {
  data: McpConnections;
  now: number;
  live: boolean;
  nameField: RefObject<HTMLInputElement | null>;
  onCreated: (created: CreatedMcpToken) => void;
  onRevoke: (id: string) => Promise<void>;
}) {
  return (
    <>
      {!live && <Reconnect action="create or revoke tokens" />}
      {data.enabled ? (
        <>
          <Endpoint address={data.endpoint} />
          <CreateTokenForm
            disabled={!live}
            nameField={nameField}
            onCreated={onCreated}
          />
        </>
      ) : (
        <p className="set-empty">{OFF_TEXT}</p>
      )}
      <TokenList
        tokens={data.tokens}
        now={now}
        live={live}
        onRevoke={onRevoke}
      />
    </>
  );
}

function Reconnect({ action }: { action: string }) {
  return (
    <p className="set-hint set-offline">
      <WifiSlash size={16} aria-hidden="true" /> Reconnect to {action}.
    </p>
  );
}

function Endpoint({ address }: { address: string | null }) {
  if (!address) return <p className="set-hint">{ENDPOINT_UNAVAILABLE}</p>;
  return <CopyField label="Endpoint address" value={address} />;
}

function CreateTokenForm({
  disabled,
  nameField,
  onCreated,
}: {
  disabled: boolean;
  nameField: RefObject<HTMLInputElement | null>;
  onCreated: (created: CreatedMcpToken) => void;
}) {
  const backend = useWorkspace((x) => x.backend);
  return (
    <AsyncForm
      submitLabel="Create token"
      disabled={disabled}
      onSubmit={async (data) => {
        onCreated(await backend!.createMcpToken(String(data.get("name"))));
      }}
    >
      <Field
        label="Connection name"
        hint={`Such as the tool's name. Works for ${MCP_TOKEN_LIFETIME_DAYS} days.`}
      >
        <input
          ref={nameField}
          name="name"
          required
          maxLength={MCP_TOKEN_NAME_MAX}
          autoComplete="off"
        />
      </Field>
    </AsyncForm>
  );
}

// The only place the token is rendered; closing the panel drops it. It is no
// live region, because a region that holds the field and its buttons is read
// out whole each time one changes. Focus moves to the token instead, and the
// notice is the field's description, so both are heard together.
function CreatedToken({
  created,
  onDone,
}: {
  created: CreatedMcpToken;
  onDone: () => void;
}) {
  const noticeId = useId();
  return (
    <div className="panel set-mcp-created">
      <p id={noticeId}>
        <strong>{COPY_NOTICE}</strong> Anyone who has it can read what you can.
      </p>
      <CopyField
        label="Token"
        value={created.token}
        describedBy={noticeId}
        focusOnShow
      />
      <p className="set-hint">Expires {settingsDateTime(created.expiresAt)}.</p>
      <button type="button" className="button small" onClick={onDone}>
        Done
      </button>
    </div>
  );
}

function TokenList({
  tokens,
  now,
  live,
  onRevoke,
}: {
  tokens: McpTokenSummary[];
  now: number;
  live: boolean;
  onRevoke: (id: string) => Promise<void>;
}) {
  if (!tokens.length) return <p className="set-empty">No tokens yet.</p>;
  return (
    <ul className="set-mcp-tokens">
      {tokens.map((token) => (
        <TokenRow
          key={token.id}
          token={token}
          now={now}
          live={live}
          onRevoke={onRevoke}
        />
      ))}
    </ul>
  );
}

function TokenRow({
  token,
  now,
  live,
  onRevoke,
}: {
  token: McpTokenSummary;
  now: number;
  live: boolean;
  onRevoke: (id: string) => Promise<void>;
}) {
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState("");
  const revoke = async () => {
    setError("");
    try {
      await onRevoke(token.id);
    } catch (e) {
      setError(errorText(e, "Unable to revoke the token."));
    }
  };
  return (
    <li>
      <TokenFacts token={token} now={now} />
      <span className="set-mcp-actions">
        {confirming && (
          <button
            type="button"
            className="button small"
            disabled={!live}
            onClick={revoke}
          >
            Revoke {token.name}
          </button>
        )}
        <button
          type="button"
          className="button small"
          onClick={() => setConfirming(!confirming)}
        >
          {confirming ? "Cancel" : "Revoke…"}
        </button>
      </span>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </li>
  );
}

// An expired token still lists, so its owner can clear it; the state is a
// word in a pill, never colour alone.
function TokenFacts({ token, now }: { token: McpTokenSummary; now: number }) {
  const expired = token.expiresAt <= now;
  return (
    <div className="set-mcp-text">
      <div className="set-mcp-head">
        <strong>{token.name}</strong>
        <StatusPill tone={expired ? "warn" : "good"}>
          {expired ? "Expired" : "Active"}
        </StatusPill>
      </div>
      <p className="set-mcp-facts">
        <span>Created {settingsDateTime(token.createdAt)}</span>
        <span>
          Last used{" "}
          {token.lastUsedAt ? settingsDateTime(token.lastUsedAt) : "never"}
        </span>
        <span>
          {expired ? "Expired" : "Expires"} {settingsDateTime(token.expiresAt)}
        </span>
      </p>
    </div>
  );
}

// The clipboard needs a secure page and permission; without it the field is
// selected so the person can copy it by hand. A field that appears because the
// person asked for it takes focus, selected, and keeps it through a copy.
function CopyField({
  label,
  value,
  describedBy,
  focusOnShow = false,
}: {
  label: string;
  value: string;
  describedBy?: string;
  focusOnShow?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const [field, setField] = useState<HTMLInputElement | null>(null);
  useEffect(() => {
    if (!focusOnShow) return;
    field?.focus();
    field?.select();
  }, [field, focusOnShow]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      // Expected where the clipboard is blocked: select it for a manual copy.
      field?.select();
    }
  };
  return (
    <div className="set-mcp-copy">
      <Field label={label}>
        <ValueInput
          inputRef={setField}
          value={value}
          describedBy={describedBy}
        />
      </Field>
      <button type="button" className="button small" onClick={copy}>
        {copied ? "Copied" : `Copy ${label.toLowerCase()}`}
      </button>
    </div>
  );
}

// Field replaces an aria-describedby set on its child, so the description
// comes in as a prop and is placed here.
function ValueInput({
  id,
  value,
  describedBy,
  inputRef,
}: {
  id?: string;
  value: string;
  describedBy?: string;
  inputRef: (element: HTMLInputElement | null) => void;
}) {
  return (
    <input
      id={id}
      ref={inputRef}
      readOnly
      value={value}
      spellCheck={false}
      aria-describedby={describedBy}
    />
  );
}

function SwitchRow() {
  const demo = useWorkspace((x) => x.demo);
  const live = useWorkspace((x) => x.online && x.connected);
  const online = useWorkspace((x) => x.online);
  const setting = useMcpSwitch(!demo && live);
  return (
    <Block
      id="mcp-connections"
      title="MCP connections"
      description={SWITCH_TEXT}
      side={
        <Switch
          name="mcp"
          label={<span className="sr-only">Allow MCP connections</span>}
          checked={setting.enabled}
          disabled={demo || !live || !setting.ready || setting.busy}
          onChange={(next) => void setting.save(next)}
        />
      }
    >
      {demo && <p className="set-hint">{DEMO_KEYS_UNAVAILABLE}</p>}
      {!demo && !online && <Reconnect action="change this" />}
      {setting.error && (
        <p role="alert" className="error">
          {setting.error}
        </p>
      )}
    </Block>
  );
}

// The connections and when they were loaded, so expiry is judged against the
// load rather than a clock that keeps ticking; a reply that arrives after the
// block closes is dropped.
function useConnections() {
  const backend = useWorkspace((x) => x.backend);
  const connected = useWorkspace((x) => x.connected);
  const [loaded, setLoaded] = useState<{ data: McpConnections; at: number }>();
  const [error, setError] = useState("");
  const [round, setRound] = useState(0);
  useEffect(() => {
    let active = true;
    if (backend && connected)
      backend.mcpConnections().then(
        (data) => active && setLoaded({ data, at: Date.now() }),
        (e) => active && setError(errorText(e, "Unable to load your tokens.")),
      );
    return () => {
      active = false;
    };
  }, [backend, connected, round]);
  return { loaded, error, reload: () => setRound((n) => n + 1) };
}

function useMcpSwitch(load: boolean) {
  const backend = useWorkspace((x) => x.backend);
  const [state, setState] = useState<{ enabled: boolean; version: number }>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    if (load && backend)
      backend.mcpSettings().then(
        (next) => active && setState(next),
        (e) => active && setError(errorText(e, "Unable to load the setting.")),
      );
    return () => {
      active = false;
    };
  }, [backend, load]);
  async function save(enabled: boolean) {
    if (!state) return;
    setError("");
    setBusy(true);
    try {
      await backend!.saveMcpSettings({ enabled, version: state.version });
      setState({ enabled, version: state.version + 1 });
    } catch (e) {
      setError(errorText(e, "Unable to save this setting."));
    } finally {
      setBusy(false);
    }
  }
  return {
    enabled: state?.enabled ?? false,
    ready: !!state,
    busy,
    error,
    save,
  };
}
