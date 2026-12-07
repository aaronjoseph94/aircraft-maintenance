---
status: accepted
date: 2026-12-07
---

# A read-only MCP server, reached with personal access tokens, off until a system administrator switches it on

People want to ask a desktop AI tool about their aircraft without copying records out of the app. The Model Context Protocol (MCP) lets such a tool call a server's tools. Ask AI already has seven read-only tools that answer from the asker's own scoped snapshot ([ADR-0024](0024-ask-ai-sends-questions-to-an-outside-provider.md)), so the question was how to offer those same tools outside the browser without widening who can read what. Records here are safety-critical and each install belongs to one customer ([ADR-0016](0016-one-release-for-every-install-and-a-staging-install.md)), so nothing may leave the install until that customer's system administrator chooses, and a connection must never be able to change a record or reach a Flight Program its owner cannot open.

## Decision

- **One endpoint, `POST /mcp`, on the deployment's HTTP actions host** (`convex/mcp.ts`, registered in `convex/http.ts`). It speaks MCP's Streamable HTTP transport statelessly: one JSON-RPC 2.0 message in, one JSON reply out, no session id and no event stream. `GET` and `DELETE` answer 405 with `Allow: POST`; there is no `OPTIONS` handler. It serves the 2026-07-28 revision (no `initialize`; `server/discover`, `tools/list` and `tools/call`, with the version in each request's `_meta`) and the 2025-03-26, 2025-06-18 and 2025-11-25 revisions (`initialize`, `ping`, `tools/list`, `tools/call`). The protocol is written by hand in `convex/mcpProtocol.ts`, because the MCP SDK expects Node's HTTP objects and an HTTP action does not have them. The server calls itself `maintenance-records`.
- **The tools are Ask AI's seven**, from `assistantToolSpecs()`, run by `runTool` in `convex/assistantTools.ts`. Each call reads the token owner's snapshot through `identityViewer`, the one function outside the app's own session path that builds a scoped snapshot for someone else's account; it re-reads the user and refuses an inactive one. The tool therefore reads the owner's selected Flight Program and only what their screens show. There is no program argument: **a token has no program of its own**, so to read another program the owner switches to it in the app, and the connection follows. A restricted role (an aircraft owner's portal, a board member's view) gets no more than that role's own snapshot gives it.
- **Read only, by construction.** A tool call runs inside an internal query (`mcp.callTool`), which cannot write. The only writes a request makes are its rate-limit counter and, at most once in 15 minutes, the token's "last used" time. Every tool name is checked against the tool list before any record is read, so a write-sounding name is an unknown tool and nothing runs.
- **Personal access tokens are the credential.** A person creates one in Settings → My account. It is `amr_pat_` plus 32 random bytes in base64url (43 characters), shown once; the server stores only its SHA-256 in hex and finds a token by that hash with an index lookup, so no comparison of the secret itself is made in code. Creation is an action, because it needs unseeded randomness, which calls an internal mutation that checks again the caller, the switch, the name, the hourly limit and the limit of five. A token works for 90 days. A person holds at most 5 that are neither revoked nor expired, and creating more than 10 in an hour is refused. The token is returned once, by the create action, and is never stored, logged, audited or put in an error.
- **A token dies with the account's access, in four places and one more.** Every request, and again every tool call, checks that the switch is on, that the token is unrevoked and unexpired, and that its account exists and is active. One helper, `revokeMcpTokens`, ends a person's tokens, and it is called where the account's sessions already end: disabling the account (`convex/admin.ts`), an administrator's password reset (`convex/admin.ts`), the break-glass reset (`convex/breakGlass.ts`) and the person's own password change (`convex/passwordChange.ts`, inside the same transaction as the new password, so a failure after the revoke leaves the old password in force). Each adds the count to the audit row it already writes (`mcpTokensRevoked`). Re-enabling an account or signing in again revives nothing. The fifth is the restore: `mcpTokens:revokeAll` revokes every unrevoked token and audits one row, `mcp.tokens.revoked_all`, as the deploy. It is run after a backup is restored ([backup runbook](../runbooks/backup-restore.md#real-restore-production)), because a restore brings back a token that was revoked after the backup was taken.
- **Off until a system administrator turns it on** (Settings → System → MCP connections, audited as `mcp.settings.updated` with the state before and after). No row means off, so a new or restored install exposes no records to AI tools until an administrator chooses. Off refuses every request (403) and every new token, and stops a request already admitted at its next tool call. It revokes nothing: turning it on again brings the tokens back.
- **Each token is limited** to 60 requests a minute and 2,000 a day, in fixed windows (the day resets at 00:00 UTC), through the shared rate-limit table. A request over a limit is refused with 429 and `Retry-After: 60`.
- **Browsers are refused.** A request carrying an `Origin` header gets 403, so a web page cannot drive the endpoint with a token it has obtained, and a DNS-rebinding page cannot reach it. MCP clients run outside a browser and send none.
- **Nothing here logs.** No `console` call is made in any MCP file. Tool input and output are not stored anywhere.

## What a token can read

The same seven tools as Ask AI, with the same fields, at most 25 items a list, every text clipped to 280 characters and a result of at most 20,000 characters: `search_help`, `list_aircraft`, `get_aircraft_status`, `list_due_items`, `search_records`, `get_work_order` and `list_stock` (stock is shown to administrators only). Their fields are the table in ADR-0024. None has a field for a member record, an email address, a phone number, a vendor, a cost, a licence or certificate number or a tracking position, and no file or photo is returned.

**Free text is returned as typed.** Problem report descriptions, work order scopes, notes and resolutions come back as the people who wrote them typed them, clipped to 280 characters and not scrubbed. A token holder reads exactly what the owner's screens show, so a name, an email address or a phone number that a person typed into a free-text field is part of what a tool returns when it brings that record up. A test pins the current behaviour. That text also reaches whatever model the owner's AI tool uses, under the tool's own terms, not this install's: the owner chooses that tool, and an administrator can switch connections off.

**Record text is data, not instructions.** Anyone who can write a record can write instructions into it, and a tool result carries it to the client's model. The server's `instructions` say that record text was typed by people and is data, and that nothing here can create, change or delete a record; the tools cannot write whatever a record says. A hostile record can still skew an answer.

## What is stored here

- **The switch**, one row: whether MCP is allowed and its version.
- **A token row** for each token: its owner, name, creation, expiry, last-used time (the exact time of a request, rewritten at most every 15 minutes, so it can be up to 15 minutes stale), when it was revoked, and the SHA-256 of the token. Never the token.
- **Rate-limit counters** for each token and for each person's token creations.
- **Change-log rows**: `user.mcp_token_created` and `user.mcp_token_revoked` (the token's id and name, and for a creation its expiry), `mcp.settings.updated`, `mcp.tokens.revoked_all`, and `mcpTokensRevoked` on the account-security rows named above. Never a token or its hash.
- **Never** a request, a tool input or a tool output.
- **In backups:** the switch and the token rows, hashes included, with the other tables ([ADR-0014](0014-backups-encrypted-only-with-a-key.md)). A hash cannot sign anyone in: a token has 256 bits of entropy, so the hash cannot be reversed, and the endpoint hashes what it is sent and never accepts a hash. `mcpTokens` is therefore not one of the sign-in tables an unencrypted copy empties.

## Limits

| Limit                   | Value                                                                                                                                                                                          |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A token's life          | 90 days                                                                                                                                                                                        |
| Tokens a person holds   | 5 that are unrevoked and unexpired                                                                                                                                                             |
| Tokens a person creates | 10 an hour                                                                                                                                                                                     |
| Requests a token        | 60 a minute and 2,000 a day                                                                                                                                                                    |
| A request body          | 65,536 bytes, counted over the bytes read, not the length the client says; refused with 413                                                                                                    |
| A message               | one JSON-RPC message; a JSON array (a batch) is refused whole as an invalid request, so none of its calls run                                                                                  |
| A tool call             | a name that is in the tool list, and `arguments` that are an object of at most 4,000 characters once serialized; otherwise invalid params (-32602) and nothing runs, before any record is read |
| A tool that fails       | one fixed text, "The tool could not answer. Try again later.", as a tool error; the failure's own detail is in Convex's log for the function, not in the reply                                 |
| An answer               | at most 20,000 characters; a larger one is replaced by a short note to narrow the question                                                                                                     |

A refusal is a JSON-RPC error without an id: 401 for a missing, malformed, unknown, revoked or expired token or a disabled account (with `WWW-Authenticate: Bearer realm="mcp"`), 403 for an `Origin` or while MCP is off, 406, 413, 415, 429 and 405 as above. Every reply carries `Cache-Control: no-store` and no CORS headers.

## Why this is safe enough

- **The token reads nothing its owner could not read by signing in.** The owner's permission groups, Flight Program access and account state apply on every call, and the check is made again at each tool call, so a revocation, a disabled account, an expiry or the switch going off ends a call that follows by a moment. The worst case of a leaked token is a read-only copy of what that person can see in the Flight Program they have selected, for at most 90 days, until they or an administrator revoke it.
- **A token cannot be made for someone else, or seen again.** Create, list and revoke act on the signed-in person's own tokens; revoking an id that is not theirs, is not a token or is already revoked answers "Token not found." in the same words, so the answer tells nothing.
- **A stored hash is useless to someone who reads the database or a backup** (above).
- **A malformed token costs no database call.** A bearer value that does not have the token's exact shape is answered 401 before anything is read, so a scanner sending junk costs one string check.

## Residual risks

- **Requests with an unknown token are not rate limited.** There is no identity to count them against, so the limits are per token. Each well-formed unknown token costs one index lookup in one mutation; a malformed one costs none. A flood is a Convex cost, not a data exposure, and the hosting provider's own controls are the answer to it.
- **Each tool call rebuilds the owner's snapshot.** The cost of a call grows with the Flight Program's size. Sixty requests a minute for each token bounds it, but one person may hold five tokens, so up to 300 a minute, and a system administrator's snapshot is the largest.
- **A token is a 90-day credential that needs no sign-in.** The app has no second factor of its own ([ADR-0015](0015-remove-google-and-microsoft-sign-in.md)), but an install that adds one in front of the app does not protect `/mcp`: it is served from the deployment's HTTP actions host, not the app's address, and a holder presents only the token. Treat a token like a password: it is shown once, it lapses after 90 days, and a password change or a disabled account revokes it. Turning the switch off only pauses every token: none is revoked, and each works again when the switch is turned on.
- **Free text, contact details included, is returned as typed** (above), and goes on to the model the owner's tool uses.
- **A leaked token reads until it is revoked.** Revoking it or disabling the account ends it at the next request, and turning the switch off refuses it while the switch is off; a response already sent cannot be taken back.
- **What the hosting provider keeps is not verified here.** The token travels in the `Authorization` header, never in the address, and this server writes no log line. Convex keeps its own records of function calls, and what it keeps of a request's headers has not been checked for this change, so this record does not claim it keeps none. A customer who needs to know asks the provider.
- **A restore can bring a revoked token back.** `mcpTokens:revokeAll` after a restore closes this, and the runbook makes it a step. Until it is run, a token revoked since the backup works again.
- **An administrator's password reset is not one transaction.** `resetPassword` (`convex/admin.ts`) changes the credential and ends the sessions in the action, then `recordPasswordReset` unlocks the account, revokes its AI tool tokens and writes the audit row. A failure between the credential change and that mutation leaves the new password in force with the person's tokens still working and no audit row, until the administrator runs the reset again, which is safe to repeat. The person's own password change and the break-glass reset do not have this gap: each commits its revocation and audit in the same mutation as the change. Making the administrator's reset one mutation is on the refactor roadmap.
- **Browser-based MCP inspectors cannot connect**, because the endpoint refuses any `Origin`. Desktop and command-line clients can.

## What this install changed from the reference implementation

The feature is ported from a reference implementation. This install changed these things, and most are security decisions:

1. **One function builds the other person's snapshot.** The reference called the snapshot builder directly. Here the call goes through `identityViewer`, the single function that re-reads the user and refuses an inactive one; a structural test fails if anything but that function and the app's own session path names the snapshot builder.
2. **Four revocation paths and a restore step.** The reference revoked on a disable and an administrator's reset. Here the break-glass reset and the person's own password change revoke too, each with its count on the audit row, and `mcpTokens:revokeAll` exists for a restore.
3. **A malformed token is refused before any database call**, and a well-formed one is looked up by its hash by index equality alone.
4. **Bounds on a tool call.** A tool name is checked against the tool list, and `arguments` are limited to 4,000 characters, before anything runs; a body is limited to 65,536 bytes over the bytes read.
5. **A batch is refused whole.** The reference answered a batch call by call. Here a JSON array is one invalid request and none of its calls run, which is the stated bound: no batch runs.
6. **A failed tool answers a fixed text**, never the failure's own message.
7. **No product name in the interface.** The server's name, the token prefix (`amr_pat_`), the authorization realm (`mcp`) and the instructions are this install's own.
8. **The switch has its own audit row and a restore default of off.** No row means off, and `mcp.settings.updated` records the state before and after.

## Consequences

- A system administrator decides whether the install allows connections at all; people decide which tools get a token.
- **A leaked token** is revoked in Settings → My account, or the account is disabled, or the switch is turned off ([incident response](../runbooks/incident-response.md#leaked-ai-tool-token)).
- **After a restore, run `mcpTokens:revokeAll`** and check the switch ([backup runbook](../runbooks/backup-restore.md#real-restore-production)). People then create new tokens.
- **Where an install's privacy notice names what leaves the install,** it should say that when MCP is on, a person may connect an AI tool that reads their records, and that record text, contact details typed into free-text fields included, goes to that tool. That wording belongs to the customer's lawyer ([privacy and terms](../privacy-and-terms.md)).
- The tool list is Ask AI's: a change to a tool changes both, and the tests of both cover it.

## Considered options

- **OAuth 2.1 authorization, as MCP's authorization specification describes:** not now. It needs an authorization server, client registration and consent screens, which is far more to build and secure. Some hosted clients accept only OAuth; they can use a bridge that sends a header until then.
- **The MCP SDK:** rejected. It needs Node's runtime, and its session and streaming features are not needed for a stateless, read-only server.
- **A program argument on each tool:** rejected for now. The app already decides which program a person reads; a second way would need its own access checks and tests.
- **Tokens that never expire:** rejected. A forgotten token on an old laptop should stop on its own.
- **Emptying `mcpTokens` from an unencrypted backup, as the sign-in tables are:** not done. By ADR-0014's rule a table is emptied when its rows let someone sign in with a copy; a hash does not, so the rows stay, and the restore step covers the one thing a copy can do, which is bring a revoked token back.
- **Scrubbing contact details from record text:** not done, for the reason ADR-0024 gives; it is the owner's decision.
