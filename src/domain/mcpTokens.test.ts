/**
 * Responsibility: Pins the AI tool connection rules a person and the server
 *   both see: the fork's token prefix, the limits and their exact refusal
 *   texts, and the token name's bounds.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/domain/mcpTokens.ts.
 */
import { describe, expect, it } from "vitest";
import {
  MAX_ACTIVE_MCP_TOKENS,
  MCP_NEEDS_LIVE_ACCOUNT,
  MCP_OFF_MESSAGE,
  MCP_PATH,
  MCP_PROGRAM_SCOPE_NOTE,
  MCP_SETTINGS_ENTITY,
  MCP_TOKEN_LIFETIME_DAYS,
  MCP_TOKEN_LIMIT_MESSAGE,
  MCP_TOKEN_NAME_MAX,
  MCP_TOKEN_NOT_FOUND,
  MCP_TOKEN_PREFIX,
  mcpTokenNameSchema,
} from "./mcpTokens";

const NAME_MESSAGE = "Name the connection in 1–60 characters.";

const nameProblem = (name: string) =>
  mcpTokenNameSchema.safeParse(name).error?.issues[0].message;

describe("the limits and their texts", () => {
  it("fixes the prefix, lifetime, count and path", () => {
    expect(MCP_TOKEN_PREFIX).toBe("amr_pat_");
    expect(MCP_TOKEN_LIFETIME_DAYS).toBe(90);
    expect(MAX_ACTIVE_MCP_TOKENS).toBe(5);
    expect(MCP_TOKEN_NAME_MAX).toBe(60);
    expect(MCP_PATH).toBe("/mcp");
    expect(MCP_SETTINGS_ENTITY).toBe("mcp-settings");
  });

  it("words each refusal exactly", () => {
    expect(MCP_OFF_MESSAGE).toBe(
      "AI tool connections (MCP) are turned off for this deployment.",
    );
    expect(MCP_TOKEN_LIMIT_MESSAGE).toBe(
      "You can have 5 active tokens. Revoke one first.",
    );
    expect(MCP_TOKEN_NOT_FOUND).toBe("Token not found.");
    expect(MCP_NEEDS_LIVE_ACCOUNT).toBe(
      "AI tool connections need a real account on a live deployment; the demo has none.",
    );
  });

  it("states that a token follows the owner's selected Flight Program", () => {
    expect(MCP_PROGRAM_SCOPE_NOTE).toBe(
      "A connected tool sees what you see in the Flight Program you have selected.",
    );
  });
});

describe("a token's name", () => {
  it("trims, and accepts 1 to 60 characters", () => {
    expect(mcpTokenNameSchema.parse("  Desktop tool ")).toBe("Desktop tool");
    expect(mcpTokenNameSchema.parse("x")).toBe("x");
    expect(
      mcpTokenNameSchema.parse("x".repeat(MCP_TOKEN_NAME_MAX)),
    ).toHaveLength(MCP_TOKEN_NAME_MAX);
  });

  it("refuses an empty, blank or 61-character name with the same text", () => {
    expect(nameProblem("")).toBe(NAME_MESSAGE);
    expect(nameProblem("   ")).toBe(NAME_MESSAGE);
    expect(nameProblem("x".repeat(MCP_TOKEN_NAME_MAX + 1))).toBe(NAME_MESSAGE);
  });

  it("measures the length after trimming", () => {
    expect(nameProblem(` ${"x".repeat(MCP_TOKEN_NAME_MAX)} `)).toBeUndefined();
  });
});
