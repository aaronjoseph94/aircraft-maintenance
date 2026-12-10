/**
 * Responsibility: The rules for AI tool connections (MCP): token lifetime,
 *   how many a person may hold, the name a token carries, and the shapes the
 *   server and Settings exchange.
 * Layer: Domain. Constants, a zod schema and types; no I/O, no React.
 * Dependencies: zod.
 *
 * A token is a personal access token: whoever holds it reads what its owner's
 * screens show, read only (ADR-0025). The server stores only its SHA-256.
 */
import { z } from "zod";

/** Every token starts with this, so a leaked one is recognisable in a scan. */
export const MCP_TOKEN_PREFIX = "amr_pat_";
/** Days a new token works for; it must then be replaced. */
export const MCP_TOKEN_LIFETIME_DAYS = 90;
/** Tokens one person may hold at once that are neither revoked nor expired. */
export const MAX_ACTIVE_MCP_TOKENS = 5;
/** The longest token name, in characters, after trimming. */
export const MCP_TOKEN_NAME_MAX = 60;
/** The change log's entity for the deployment-wide MCP switch. */
export const MCP_SETTINGS_ENTITY = "mcp-settings";
/** The path of the MCP endpoint on the deployment's HTTP actions host. */
export const MCP_PATH = "/mcp";

/** Shown wherever MCP is refused because the switch is off. */
export const MCP_OFF_MESSAGE =
  "AI tool connections (MCP) are turned off for this deployment.";
/** Shown when a person already holds MAX_ACTIVE_MCP_TOKENS tokens. */
export const MCP_TOKEN_LIMIT_MESSAGE = `You can have ${MAX_ACTIVE_MCP_TOKENS} active tokens. Revoke one first.`;
/** Shown for a token that is not the person's own or is already revoked. */
export const MCP_TOKEN_NOT_FOUND = "Token not found.";

/** Shown in the demo, which has no endpoint and makes no token. */
export const MCP_NEEDS_LIVE_ACCOUNT =
  "AI tool connections need a real account on a live deployment; the demo has none.";

/**
 * Says which records a token reads. It has no program of its own: it follows
 * the Flight Program its owner has selected, as their screens do.
 */
export const MCP_PROGRAM_SCOPE_NOTE =
  "A connected tool sees what you see in the Flight Program you have selected.";

/** A token's name: what the person calls the tool it connects. */
export const mcpTokenNameSchema = z
  .string()
  .trim()
  .min(1, "Name the connection in 1–60 characters.")
  .max(MCP_TOKEN_NAME_MAX, "Name the connection in 1–60 characters.");

/** A token as its owner's Settings lists it; never the token itself. */
export interface McpTokenSummary {
  id: string;
  name: string;
  createdAt: number;
  expiresAt: number;
  /**
   * The exact time of a request, rewritten at most every 15 minutes, so it
   * can be that far behind the latest one; absent until used.
   */
  lastUsedAt?: number;
}

/** What Settings → My account shows about the person's connections. */
export interface McpConnections {
  /** Whether a system administrator allows MCP connections. */
  enabled: boolean;
  /** The URL a client connects to; null when the deployment cannot say. */
  endpoint: string | null;
  /** Unrevoked tokens, newest first; expired ones included. */
  tokens: McpTokenSummary[];
}

/** A token just created: the only time the token itself is returned. */
export interface CreatedMcpToken {
  token: string;
  endpoint: string | null;
  expiresAt: number;
}

/** The system administrator's MCP switch. */
export interface McpSettings {
  enabled: boolean;
  version: number;
}
