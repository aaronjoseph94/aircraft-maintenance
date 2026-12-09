# Connecting an AI tool (MCP)

[User guide](Home.md)

**What this is for:** to let an AI tool on your computer read your records
and answer questions about your aircraft, without you copying anything out of
the app.

**Example:** Jordan Lee connects a desktop AI tool and asks "Which aircraft
have something due this month?" The tool reads the records the way Jordan's
own screens show them and answers from them.

An AI tool that speaks the Model Context Protocol (MCP) can read your records
through this app. It uses the same seven read-only tools as **Ask AI**, and
sees exactly what your own screens show: the Flight Program you have selected,
the aircraft your access allows, and nothing you couldn't open yourself. It
can't create, change or delete anything.

A system administrator must first turn on **Allow MCP connections** in
**Settings → System**. It is off until then. The demo has no accounts, so it
can't make connections.

## Create a token

1. Open **Settings → My account → AI tool connections (MCP)**.
2. Under **Connection name**, enter the tool's name or what you use it for,
   and choose **Create token**.
3. Choose **Copy token**. The token is shown this once; if you lose it,
   revoke it and create another. Choose **Done** when you have copied it.
4. Choose **Copy endpoint address**, at the top of the same block. It is the
   address the tool connects to.

A token starts with `amr_pat_`, works for 90 days, and you can hold up to 5 at
a time that are neither revoked nor expired. You can create 10 in an hour.
Anyone who has a token can read what you can, so keep it like a password:
don't paste it into a chat, a document or a ticket.

If the block says the endpoint address is not available, the deployment
cannot name it; ask a system administrator.

## Set up the tool

Any MCP client that can send a header to a remote (Streamable HTTP) server
needs two things:

| Setting       | Value                            |
| ------------- | -------------------------------- |
| URL           | The address shown in Settings    |
| Authorization | `Bearer ` followed by your token |

Where a tool can't send a header itself, a bridge program that does can sit
between them. Restart the tool after you save its settings. It then lists the
app's tools: `search_help`, `list_aircraft`, `get_aircraft_status`,
`list_due_items`, `search_records`, `get_work_order` and `list_stock`.

## What it can and can't do

- **Reads only.** No tool writes, and the server refuses anything else.
- **Your access, your program.** A connected tool sees what you see in the
  Flight Program you have selected. It follows you: to read another program
  you belong to, switch to it in the app.
- **It returns what was typed.** Problem reports, work order scopes and notes
  come back as the people who wrote them typed them, clipped to 280
  characters. A name, email address or phone number typed into one of those
  fields comes back too, and goes on to the model your tool uses. That model
  is under your tool's terms, not this app's.
- **A help, never the record.** An AI tool can be wrong. Whether an aircraft
  may fly rests with the certificated mechanic or inspector, and with the
  records they sign.
- **Limits.** Up to 60 requests a minute and 2,000 a day for each token; past
  that the tool is told to wait a minute.
- **Browser tools can't connect.** The server refuses requests from web pages,
  so use a desktop tool or a command-line client.

## Revoke a token

In **Settings → My account → AI tool connections (MCP)**, choose **Revoke…**
beside the token, then **Revoke** followed by its name to confirm. The tool
stops at its next request. Each token shows its state (**Active** or **Expired**), when
it was created, when it was last used and when it expires.

A token also stops when it expires, when you change your password, when a
system administrator disables your account or resets your password, and
after the break-glass reset of an administrator's password. A token stopped
this way doesn't come back when the account is re-enabled; create a new one.
While **Allow MCP connections** is off, every request is refused, but no
token is revoked: they work again when it is turned back on. After the
deployment's records are restored from a backup, every token is revoked and
people create new ones.

Creating and revoking a token is recorded in the change log, with its name but
never the token itself. If you think a token has leaked, revoke it at once;
your Flight Program administrator or a system administrator can disable the
account if you can't.
