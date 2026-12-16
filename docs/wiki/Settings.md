# Settings

[User guide](Home.md)

**What this is for:** **Settings** (the last link under Manage, or
**Settings** under your name) changes how the app behaves.

**Example:** Jordan Lee turns on **Larger text** for gloved hands, and Alex
Morgan stores the program's labor rate.

Each section shows only to those allowed to change it. Owners and board
members have no Settings page.

On a wide screen the sections are listed down the left, stay in view while
you scroll and mark the section you are reading; on a narrower one they are a
row of links above the first section.

Each section holds one or more cards of related rows. A row shows its name
and current value or status at the left and its button or switch at the
right; on a phone the button drops under the name.

![Settings](images/settings.png)

| Section        | Who                                                                    |
| -------------- | ---------------------------------------------------------------------- |
| My account     | Everyone                                                               |
| Alerts         | Everyone                                                               |
| This device    | Everyone                                                               |
| AI             | Everyone (system administrators also set up Ask AI and the MCP switch) |
| Flight Program | Flight Program administrators                                          |
| Organization   | System administrators                                                  |
| System         | System administrators                                                  |

## My account

| Item              | What you can do                                                                                                  |
| ----------------- | ---------------------------------------------------------------------------------------------------------------- |
| Name, email, role | Read only. A system administrator sets your name and email; your Flight Program administrator sets your access.  |
| Password          | **Change password**: other devices sign out, alerts turn off. A system administrator resets a forgotten one.     |
| Certifications    | **Edit my certifications**: Pilot, and Certified mechanic with Airframe, Powerplant and Inspection Authorization |
| Help              | **About these records**: how this install keeps its maintenance records                                          |

### Certifications

1. Choose **Edit my certifications** (or **My certifications** under your
   name).
2. Tick **Pilot** or **Certified mechanic** and enter the number and dates.
3. Attach copies if needed: PDF, JPEG, PNG, WebP, HEIC or HEIF, up to 5 MiB
   each. Only you and system administrators can open them.
4. Save. A new or changed certificate is "Waiting for approval" until a system
   administrator, or a Flight Program administrator of your program, approves
   it.

Until approved, it is not printed on logbook entries, not offered under **Use
saved certification**, and does not allow the inspection signoff.
Certifications grant no other permission. Nobody approves their own.

## Alerts

**Email me a daily alert digest**, **Email me urgent alerts at once** and
**Alert this device**. The bell itself is under [Alerts](Alerts.md).

## This device

These settings stay on this device and do not follow your account.

| Setting         | Does                                                                                               |
| --------------- | -------------------------------------------------------------------------------------------------- |
| Theme           | **Light**, **Dark** or **Match this device**. The sun and moon button in the top bar switches too. |
| **Larger text** | Makes everything about a fifth larger, for reading and gloved hands                                |
| Offline data    | When your offline access ends, the last sync, pending entries, and **Open Sync center**            |

## AI

Everyone has **AI tool connections (MCP)** here for their own tokens. System
administrators also see **Ask AI** and **MCP connections** above it, in this
order. Links to `/settings#ask-ai`, `#mcp-connections` and
`#ai-tool-connections` open the section, and the section list marks it
current, for everyone: a person who is not an administrator has no Ask AI or
MCP block, so those links take them to the section itself. Owners and board
members have no Settings page.

### Ask AI

Only system administrators see this panel. Ask AI stays off, sends nothing
and costs nothing until you save a key and switch it on. It answers questions
from the user guide and from each person's own records, read only
([Ask AI](Ask-AI.md)).

The panel opens with its status (**Off**, **Needs a key**, on but with no key
for the chosen provider and API address, or **On**) and "This month: $X of
$Y", what questions have cost this month against the monthly cap. The month is
the UTC calendar month. Once spend reaches 80% of the cap, the panel adds
"80% of this month's Ask AI budget is used." At the cap, questions are
refused until the 1st.

| Control                                                            | Does                                                                                                                                                                                                                                                                 |
| ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Ask AI on**                                                      | Switches asking on or off for everyone                                                                                                                                                                                                                               |
| **Provider**                                                       | **Anthropic**, **OpenAI**, **Groq**, **OpenRouter**, **Google Gemini**, **Mistral**, **DeepSeek**, **xAI** or **Other (OpenAI-compatible)**. Choosing one fills in its default model and list prices                                                                 |
| **Model**                                                          | Chosen from the provider's list; choosing one fills in its list prices. A saved model the list lacks stays selected. Typed for **Other (OpenAI-compatible)**                                                                                                         |
| **API address**                                                    | For **Other (OpenAI-compatible)** only: the API root, starting with https://. Questions and record details go to this address, so use only a provider your organization has an agreement with                                                                        |
| **Monthly cap (US dollars)**                                       | The most questions may cost in a month, from $0 to $200, in whole cents. $25 until you change it                                                                                                                                                                     |
| **Input $ per million tokens** and **Output $ per million tokens** | Shown only for a model the provider's list lacks, or when the saved prices differ from the list price; otherwise the list prices are saved without being shown. Once they appear they stay until you save. Each question is counted at these prices when it is asked |
| **Save Ask AI settings**                                           | Saves all of the above: "Ask AI settings saved."                                                                                                                                                                                                                     |
| **Update…** beside the key                                         | Opens **Update Ask AI key**: enter the **New API key** and choose **Save key** ("Ask AI key saved."). The key shows **Key saved** or **No key**                                                                                                                      |

The key is sealed on the server and never shown again, and the field is empty
each time the dialog opens. It works only for the provider and API address it
was saved for: after changing either, save a new key ("Changing the provider
means entering its key again."). Switching Ask AI off, or changing its
provider, address, model or key, stops a question already running.

Saving is refused with "Enter a monthly cap from $0 to $200.", "Enter a price
per million tokens above $0 and at most $1000.", "Enter the model name as the
provider writes it: …" or "Enter the provider's API address, starting with
https://." A key outside 16 to 512 letters, digits or symbols is refused with
"Enter the provider's API key: 16 to 512 letters, digits or symbols, without
spaces." If someone else saved first, the panel reloads with their values and says
"This record was changed by someone else. Review the differences." Both saves
are recorded in Change history, a key as replaced and never its value;
questions and answers never are. Saving needs a connection.

Program managers do not see this panel, and no permission group grants it.
What leaves the install, and why, is in
[ADR-0024](../adr/0024-ask-ai-sends-questions-to-an-outside-provider.md).

In the demo, the panel reads **Off** with "Not set up in the demo." and
"Not available in the demo: keys and accounts are saved only on a live
deployment." It has no form, and the demo's Ask AI sidebar searches only.

### AI tool connections (MCP)

Lets an AI tool on your computer read your records, read only. The steps are
in [Connecting an AI tool (MCP)](Connecting-an-AI-Tool.md); this section says
what the blocks in Settings do.

**Settings → AI → AI tool connections (MCP)**, for everyone with an
account:

- **Endpoint address** and **Copy endpoint address**: where the tool
  connects.
- **Connection name** and **Create token**: makes a token that starts with
  `amr_pat_`, good for 90 days, up to 5 at a time. It is shown once, with
  **Copy token**, until you choose **Done**.
- Your tokens, each with its state (**Active** or **Expired**), when it was
  created, last used and expires, and **Revoke…**.

A connected tool sees what you see in the Flight Program you have selected.
The block says so, and says when connections are off. The demo has no
accounts, so its block only explains that connections need a real one.

**Settings → AI → MCP connections**, for system administrators only: the
**Allow MCP connections** switch. It lets people connect their own AI tools
to read their records; each tool gets a token that works like its owner.
It is off until a system administrator turns it on. Turning it off refuses
every request at once and revokes nothing: tokens work again when it is
turned back on. Each change is in the change log, with who and when.

## Flight Program

| Item                    | Does                                                                                                                                  |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Program details         | **Edit Flight Program details**: name, address, contact, email, website                                                               |
| Default labor rate      | The current rate and **Change rate**, which opens **Rate per hour (USD)** with **Save** and **Close**. Existing labor keeps its rate. |
| Program expiring dates  | Insurance, registration and other renewals ([Alerts](Alerts.md#expiring-dates))                                                       |
| Aircraft Spruce account | Links the program's Aircraft Spruce account (**Update…**)                                                                             |
| CSV extract (partial)   | Some tables as CSV; not a backup ([CSV extract](Records-Package-and-Exports.md#csv-extract))                                          |

## Organization

Install-wide settings every Flight Program shares.

| Item              | Does                                                                                                                                                                                       |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Getting started   | Every setup step and whether it is done, each linking to where it is done; **Hide from the overview** or **Show on the overview** for the whole install                                    |
| Details           | The organization's name, short name, address with contact, website and certificate number (**Save details**)                                                                               |
| Look              | The install's accent color, chosen from six presets with a preview (**Save accent color**), and its logo, icons and default aircraft photo ([Look](../organization.md#look))               |
| Flight types      | What the flight form offers as **Type of operation**: **Add a flight type**, **Make default**, move up or down, **Retire…** and **Restore**                                                |
| Records time zone | The calendar the server keeps for overdue alerts, new work order and job card number years, board quarters and exports: **Change time zone**, or **Keep this time zone** while unconfirmed |
| Privacy and terms | Each text's current version, date and publisher; **Edit privacy notice** and **Edit terms of use** open the editor, which publishes the next version (**Publish version N**)               |

Getting started is checked from the server when the block opens and after
each hide or show, so it needs a connection; a change saved in another block
shows the next time Settings opens. Offline the block reads "Connect to check
setup progress." A failed check shows its error with **Try again**. The steps are in
[Install setup](../install-setup.md#getting-started).

Every view sees the name, certificate number and postal address on **About
these records**; only system administrators see the contact name, email and
phone. A save that changes nothing says "No changes to save." The fields are
in [Organization](../organization.md).

A type is retired, never deleted, so flights keep the type they were logged
with. To fix a spelling, add the corrected type and retire the old one. The
rules are in [Flight types](../flight-log-options.md#flight-types). Changes
need a connection; offline the block reads "Reconnect to change." A link to
`/settings#organization-flight-types` opens the block itself.

A records time zone change needs a reason, which everyone sees on **About
these records** and on exports. The block asks before a change and says when
it moves today's date or the year of new work order and job card numbers.
Nothing recorded is re-dated or renumbered. The rules are in
[Records time zone](../records-time-zone.md).

The privacy and terms editor keeps an unpublished draft on the device, for
the administrator who wrote it only, until it is published, and clears it at
sign-out and when the session ends. Publishing needs a connection and a note
saying what changed, and is refused while the text holds a `[[placeholder]]`
or the text or note holds a hidden or control character. In the demo the editor opens but cannot publish. The rules
are in [Privacy notice and terms of use](../privacy-and-terms.md).

## System

| Item                      | Does                                                                                                                                                                                                                                           |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Deployment status         | What the deployment has turned on (alert email, device alerts, browser error reporting)                                                                                                                                                        |
| Off-site backups          | The copy of all records and files that each backup run uploads to Cloudflare R2 (not encrypted unless a backup key is set): when the newest was made, its size, the last monthly copy, and a warning when it is more than 26 hours old         |
| FAA API key and renewal   | **Update…** stores the FAA key and its expiry date. Status: **Active**, **Renew soon**, **Expired**, **No expiry date** or **Not set up**. **Request / renew key at FAA** opens the FAA site.                                                  |
| Address verification      | The address lookup key (**Update…**)                                                                                                                                                                                                           |
| Email sending             | The install's own Resend key and sender address for alert email (**Update…**). A test email goes to you before anything is saved. **Send test email** and **Turn off email** while it is on. Alert email comes only from here once it is saved |
| Flight tracking           | On or off, the provider, its key and the monthly budget in US dollars ([Flight tracking](#flight-tracking))                                                                                                                                    |
| Deployment expiring dates | Dates the deployment must renew ([Alerts](Alerts.md#expiring-dates))                                                                                                                                                                           |
| CSV extract (partial)     | Some tables, all programs                                                                                                                                                                                                                      |

Backups do not run on a schedule yet: whoever runs the deployment starts each
run by hand, so the warning shows once the newest copy is more than 26 hours
old. Until the first copy is recorded, Off-site backups reads "No off-site
backup has been recorded yet."

Keys are stored on the server and never shown again or kept offline. The demo
accepts no keys, except flight tracking's, which it checks and drops. How backups and restores work is in the
[backup runbook](../runbooks/backup-restore.md).

### Flight tracking

Only system administrators see this panel. Tracking stays off, and costs
nothing, until you save a key and switch it on.

The panel opens with its status (**Off**, **Needs a key** or **On**) and
"This month: $12.50 of $50.00", what tracking has spent against your budget.

1. Choose the **Provider** your organization has an account with and enter
   its key under **API key**. The key is never shown again; once one is
   saved the field reads "Saved. Leave blank to keep it."
2. Set the **Monthly budget (US dollars)**: more than $0 and at most $200 a
   month, in whole cents (as in 12.34), $50 until you set it. It is the most tracking may spend in a
   month, whichever provider you choose; the app works out the provider's
   own unit from it (whole credits for AirNav Radar and Flightradar24), and
   changing the provider keeps the figure. Plan fees aren't counted, so pick
   a plan that fits it. This panel does not edit the providers' prices; it
   sends the saved ones back unchanged. A bad figure is refused when you
   choose **Save tracking settings**, under the field.
3. Tick **Tracking on** and choose **Save tracking settings**. A key you
   typed is saved first, then the settings. If the settings are refused, the
   key stays saved and the form says "The key was saved, but the settings
   were not." with the reason after it.

Program managers see it at once. Give any other group that should see it
**See flight tracking** under
[Administration → Permission groups](Administration.md#permission-groups). Each change (the monthly budget included), and each key replaced, is in
the change log with who and when, never the key. Flightradar24 answers
positions only, so routes can't be looked up while it is the provider. How it
works and what it costs: [Flight tracking](Flight-Tracking.md).

In the demo, tracking starts off and takes any well-formed key, which it
checks and drops; its provider is fake.

In the demo only, System ends with **Download this demo's data**: **Download
demo data** saves everything the browser's demo holds as one JSON file. It
cannot be imported into a live deployment.
