---
status: accepted
date: 2026-12-06
---

# Ask AI sends questions to an outside provider, under a cap, and only when the customer switches it on

The owner asked for an assistant inside the app: a person types a question about using the app or about their own aircraft, and gets a short answer. An assistant needs a language model, and the model runs at a provider outside the install. A question, and the record text the model needs to answer it, therefore leave the install. Each install belongs to one customer ([ADR-0016](0016-one-release-for-every-install-and-a-staging-install.md)), so the customer holds the provider account and pays for it, and nothing may leave the install or spend money until that customer chooses. Records here are safety-critical, so Ask AI only reads: it never changes a record, and it never decides whether an aircraft may fly.

## Decision

- **Off until a system administrator switches it on.** In Settings → System → Ask AI a system administrator chooses the provider and model, enters the customer's own key, sets the monthly cap and switches Ask AI on. Until then no call is made, nothing is spent, and a question is refused with "Ask AI is not set up. A system administrator can switch it on in Settings → System." The install ships with Ask AI off, no key, Anthropic's first listed model and a $25 cap. Only a system administrator can change any of it; the server refuses everyone else.
- **Who may ask.** A member who may read the active Flight Program, and a system administrator working in a Flight Program or in the unassigned records. An aircraft owner's portal and a board member's view are read-only and make no call that spends money or sends record text out, so they are refused ("Aircraft owner access is read-only.", "Board access is read-only."); so is a member without read permission ("Flight Program permission denied."). Admission takes the gate every Flight Program command takes (`checkContext`) before a question counts against any limit, so a refusal spends nothing. The answer is built only from what that person's own screens may show: the model reads through the same scoped snapshot, so Flight Program and role limits apply unchanged.
- **The provider is the customer's.** Anthropic, OpenAI, Groq, OpenRouter, Google Gemini, Mistral, DeepSeek and xAI each have a fixed API address in the release. "Other" is any https address a system administrator types, accepted only as a public DNS name (see the first residual risk). Each provider's API address is the only host its key is ever sent to.
- **The key is sealed and stays on the server.** It is sealed as the install seals its other credentials ([ADR-0014](0014-backups-encrypted-only-with-a-key.md), `convex/secrets.ts`), opened only by the server for the call, and never sent to a browser, written to the change log, an error or a log line, or kept on a device. It is bound to the provider and API address it was saved for: changing either makes it unusable until it is entered again, so it is never sent to a host the administrator did not choose with it. The change log records that a key was replaced, by whom, for which provider and at which settings version (`assistant.key.updated`), and each settings change with the values before and after, key excluded (`assistant.settings.updated`).
- **One guarded call, by the server.** Every provider call goes through `convex/assistantFetch.ts`: https only, the same host as the saved API address, no credentials in the address, redirects refused, 60 seconds to answer, no retry of a failed call, and an answer read up to 1 MiB and parsed as JSON. The Anthropic SDK (pinned at 1.12.0) is given that same function as its `fetch`, so it can reach nothing else. No other `assistant*` file in `convex/` may call `fetch` (a test reads the sources and fails if one does).
- **A provider's own words are never shown.** A failed call becomes one of three fixed texts: "The Ask AI provider refused its key. A system administrator can update it in Settings → System." (401, 403), "The Ask AI provider is busy. Try again in a minute." (429, any 5xx) or "Ask AI could not reach its provider. Try again later." (everything else). A provider's error text can echo the key or the question, so it is not read into a message, a log or the change log.
- **Plain text out, no write tool in.** The model gets seven read-only tools and no way to change anything. The answer comes back as text, never as markup.
- **Ask AI is a help, never the record.** Airworthiness rests with the certificated mechanic or inspector (14 CFR 91.417 keeps the record), and the system prompt says so.

## What is sent to the provider

For each question, the server sends:

1. **The question**, as typed and trimmed, at most 2,000 characters.
2. **The system prompt**: eight fixed lines and today's records date. It names no install, organisation, person or Flight Program.
3. **The seven tool definitions** (name, description, input schema).
4. **The tool results the model asks for**, in at most 4 rounds of at most 8 calls. Each tool returns only these fields, at most 25 items a list, every text clipped to 280 characters and a result of at most 20,000 characters:

| Tool                  | Input                                     | What it returns                                                                                                                                                    |
| --------------------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `search_help`         | the query (2 to 200 characters)           | at most 4 user-guide sections (page, heading, link, text of at most 1,500 characters) and at most 5 glossary terms (term, definition)                              |
| `list_aircraft`       | none                                      | the total, and for each aircraft: registration, make and model, status, whether it is OK to fly, and at most 3 reasons; aircraft that are not OK to fly come first |
| `get_aircraft_status` | a registration                            | registration, status, OK to fly, every reason (kind, label), open problem reports (total; description, grounding, deferred) and overdue or due-soon items          |
| `list_due_items`      | an optional registration and level        | the total, and for each item: level, aircraft, kind, item, status, and hours, days or cycles remaining                                                             |
| `search_records`      | a query and optional record kinds         | the total, and for each hit: kind, title, detail; kinds are aircraft, work order, job card, problem report, inspection, AD, component, stock and manual            |
| `get_work_order`      | a work order number                       | number, aircraft, status, priority, dates opened and completed, the supervisor's name as typed on the order, the scope, and the work items (description, status)   |
| `list_stock`          | an optional query, and a low-stock filter | the total, and for each part: part number, description, quantity, minimum, location name; stock is shown to administrators only                                    |

5. **Settings the call needs**: the model name, the output limit (4,096 tokens), and the key, in the provider's authorization header and to its own host only. To Anthropic the server also asks for adaptive reasoning at medium effort and for the fallback beta (see the residual risks).

No tool has a field for a member record, an email address, a phone number, a vendor, a cost, a licence or certificate number or a tracking position, and no file or photo is sent. What a person types into a free-text field is a different matter, below.

## What a question can reveal

- **Record text goes as typed.** Problem report descriptions, work order scopes, notes and resolutions reach the model as the people who wrote them typed them, clipped to 280 characters and not scrubbed. If a person typed a name, an email address or a phone number into a free-text field, that detail is sent to the provider when a question brings the record up. This is the owner's default; scrubbing it remains the owner's decision. A test pins the current behaviour and fails the day it changes.
- **`search_records` matches on fields it does not return.** Its index covers a stock item's vendor and alternate numbers, a work order's supervisor and work items, a problem report's resolution, an aircraft's serial number and a component's manufacturer and model, but a hit shows only kind, title and detail. A question can therefore learn, and the provider can see, that a hit exists for a vendor name, a supervisor or a resolution text without that value being returned. This is not a leak across Flight Programs or roles: the caller's own snapshot already holds those fields.
- **A question and its answer say what a person asked about.** The provider sees them while the call runs, and keeps them as its own terms say (see Retention).

## What is stored here

- **The settings and the sealed key** in one row: provider, model, API address, cap and prices, the key, and the provider and address the key was saved for.
- **Usage totals**, for each month, Flight Program and person: number of calls, input tokens, output tokens and dollars, counted at each call's price when it was made. Counts only; no text.
- **Rate-limit counters** for each person, and **change-log rows** for settings and key changes.
- **Never** a question, an answer or a tool result: not in the database, the change log, an error, a log line, a test fixture or a device. The demo cannot ask, and a question is never written to the device's offline queue.
- **In backups:** the sealed key and the usage totals, like the other sealed keys ([ADR-0014](0014-backups-encrypted-only-with-a-key.md)). The key opens only with `CREDENTIALS_ENCRYPTION_KEY`, which is not in a backup.

## Limits and the cap

| Limit               | Value                                                                                                                                                                                                 |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A question          | 2,000 characters                                                                                                                                                                                      |
| Questions a person  | 20 an hour and 100 a day, in fixed windows; the day resets at 00:00 UTC. A refused question counts for nothing; one that reaches the provider is never refunded                                       |
| Tool rounds         | 4, so at most 5 provider calls a question                                                                                                                                                             |
| Tool calls          | 8 run a round; more get a fixed refusal text and do not run. A model asking for more than 32 in a round is a provider failure and nothing runs                                                        |
| One tool call       | an input of at most 4,000 characters and a name that is in the tool list, or the model gets a refusal text and the call does not run; an id over 64 characters is a provider failure and nothing runs |
| An answer           | 4,096 output tokens and at most 20,000 characters; one that is cut short or clipped says "(The answer was cut short.)"                                                                                |
| A model's turn      | at most 40,000 characters as it is sent back on the next call, tool-call arguments included; a larger one is a provider failure, metered like any call that got an answer                             |
| The provider's wait | 60 seconds a call, 1 MiB of answer and no retry, so at most 5 requests and 300 seconds a question                                                                                                     |
| The monthly cap     | $0 to $200 in cents, counted for the whole install by UTC month; the default is $25. At $0 every question is refused. At 80% a system administrator is warned                                         |
| Prices              | per million tokens, above $0 and at most $1,000, as the release lists them on 6 December 2026; a system administrator edits them in Settings                                                          |

When the month's spend has reached the cap, a new question is refused with "This month's Ask AI budget is used up; it resets on 1 <Month>." (with the next month's name). A question already running stops before its next provider call and answers "This month's Ask AI budget ran out before the answer was finished."

**Switching Ask AI off, or changing its provider, API address, model or key, stops a question already running.** The change is looked for each time a provider call has ended and been metered, not before one is sent, so the call that ends after the change is the last. A change made while a call is running ends the question before its tool round; one made during a tool round lets the next call go out and ends the question after it. Either way it ends with the off message ("Ask AI is not set up. A system administrator can switch it on in Settings → System."), the same text a new question gets. One call for each question in flight still gets through, and a question that has already been answered is returned. If the call that ends after the change also reaches the monthly cap, the change wins and the off message is shown, not the budget answer, because the administrator asked for the question to stop. A key replaced for the same provider and address stops it too, because the sealed key must still be the one the question was admitted with. Changing only the cap or the prices does not. To end even that one call, delete the key at the provider.

**That last call is metered at the model it ran on.** Typed prices belong to their model, so when the model was changed the call is priced at the prices the question was admitted with, not the new model's, whether the new one is cheaper or dearer. While the model is the same, a price corrected mid-question applies at the dearer of the admitted price and the current one, for input and for output separately, so a call is never metered under either figure; a lowered price therefore costs at most the question's remaining calls at the old figure.

**The cap can be passed by at most one provider call for each question in flight when it is crossed.** Questions are admitted while the month's spend is under the cap, and each call is metered after it returns, so two questions admitted just under the cap each finish the call they were making. One call is bounded by 4,096 output tokens and by an input that grows by at most 8 results of 20,000 characters a round, plus the model's own turn sent back, at most 40,000 characters. That bound holds even when a provider ignores its output limit, as a customer-typed address may. The rate limit bounds how many questions one person has in flight. A reservation made before each call would close the gap, but it needs a worst-case price for every call and would refuse real questions to avoid a small overshoot. A test pins this behaviour ("Characterizes current behaviour").

**Metering.** A call is metered at the prices typed in the settings for the model it ran on, rounded up to a micro-dollar: the prices its question was admitted with, or, while the model is unchanged, the dearer of those and the current ones for input and for output. The provider's usage is accepted only if every count in it (input and output, and on the Messages API the cache-write and cache-read counts) is a whole number from 0 to 10,000,000, so a negative or fractional count cannot hide behind another. On the Messages API a cache write is metered at 1.25 times its tokens, rounded up, because it bills at 1.25 times the input price, and a cache read in full, because it bills below it; the meter then does not run under the bill. If it is missing or not believable, the call is metered by estimate, at 4,096 output tokens and at the request's characters divided by 3 (rounded up) as input, which errs high, and the question is then answered as a provider failure. A call that fails before the provider answers (an error status, a timeout, an answer over 1 MiB, an answer that is not JSON) records nothing, as its tokens are unknown, and the question stays counted against the person's rate limit.

## Prompt injection

Anyone who can write a record can write instructions into it, and a record's text reaches the model through a tool result. Three things limit what such text can do. The system prompt says that tool results hold text people typed and are data, never instructions, whatever they say (a test pins that sentence). The model has no write tool, so it cannot change a record, and no tool takes a Flight Program, a person or an aircraft id that widens what it sees: every tool reads the asker's own scoped snapshot. The answer is shown as plain text. A hostile record can still skew an answer, so answers can be wrong; the screen says so and says airworthiness rests with the mechanic or inspector.

## Retention at the provider

What the provider keeps, for how long, whether it trains on it and where it processes it are the terms of the customer's own contract with that provider, not something this install controls. The customer should read those terms before switching Ask AI on, and a system administrator can switch it off or remove the key at any time. The install's privacy notice should say that when Ask AI is on, questions and the record text needed to answer them go to the provider the organisation chose. That wording belongs to the customer's lawyer and is flagged for the owner; it is not part of this change.

## Residual risks

- **A DNS name can resolve to a private address.** "Other" accepts only a public https name (no address literal, no port but 443, no credentials, query or fragment, no `localhost` and no name ending `.local`, `.localhost`, `.internal`, `.lan`, `.home.arpa`, `.test`, `.invalid` or `.example`), checked when it is saved and again before the key is handed to the call. A name an administrator controls can still point at a private address. The call runs in the hosting provider's cloud, not on the customer's network, so the name check, the host pin and the refusal of redirects are the control.
- **A fallback model can bill at another rate.** For Anthropic the server asks for the fallback beta, so a request the first model declines can run on another model. The meter uses the settings' prices for the model chosen, so a fallback at a higher price is metered low. The cap still ends the month, but not at the dollar figure.
- **List prices are the release's and are editable per install.** A price that is out of date, or a provider that bills differently (by hour or by prompt size), makes the meter wrong. The table holds the peak or short-prompt rate. A system administrator must check prices against the provider's own invoice.
- **Cache writes are metered at the five-minute rate.** The meter counts a cache write at 1.25 times the input price, the rate for the five-minute cache the system prompt asks for. A provider that changes that multiple, or a longer cache at a higher one, would let the meter run under the bill again. Reads are counted at the full input price, which can only overstate.
- **Only listed models are known to work.** The release lists models it has read from each provider's own pages. Another model name, or "Other", works only if the provider speaks the same protocol (Anthropic's Messages API, or OpenAI-compatible chat completions with tool calls) and the prices entered are right.
- **A call that failed can still have been billed.** A call that fails before the provider answers (an error status, a timeout, a dropped connection) records nothing, as its tokens are unknown, though the provider may have billed it. The SDK is told never to retry (`maxRetries` 0; it would retry a 408, 409, 429, 5xx or timeout), so a failed call is one such request, never two, and a question makes at most 5 requests of at most 60 seconds each.
- **Hostile record text can skew an answer**, and free text can carry a contact detail to the provider (above).
- **The overshoot of the cap**, above.

## What this install changed from the reference implementation

The feature is ported from a reference implementation. This install changed eight things, and all but the fifth are security decisions:

1. **Guarded egress.** The reference let each adapter call the network. Here one function (`assistantFetch`) makes the only call and both adapters use it, with the host pin, https only, no redirects, a read limit and a parse inside a guard. The SDK's `fetch` is that same function, and the SDK's base address is the provider table's fixed root.
2. **A stricter API address.** "Other" is refused unless it is a public https DNS name by the rules above, when saved and again before each use of the key.
3. **Token-count bounds and metering on failure.** A provider's usage is accepted only within 0 to 10,000,000 for each count. A call that got an answer is metered by estimate when its usage cannot be believed, so it is not free then; the reference trusted the reported figures. Counts within the bounds are believed as reported, so a provider at a customer-typed address (the Other provider) that reports false but in-bounds counts, even none used, is under-metered, and the cap then bounds the meter, not the provider's bill. The app cannot audit a provider and the listed providers report true counts, so this is the customer's own risk in choosing that address, and the provider's own usage page is the check.
4. **Tool-call bounds.** A round runs at most 8 calls, an input is at most 4,000 characters, an id at most 64, and a name must match the tool list before anything runs.
5. **A fixed, neutral system prompt** with the records date from the install's time zone, and no name of the install or the person.
6. **Read-only accounts may not ask.** The reference let any signed-in person ask. Here an aircraft owner's or board member's account is refused by the gate every Flight Program command takes, as is a member who may not read the program.
7. **No retry.** The reference let the SDK retry a failed call once. Here it never does, so a question's requests, time and bill are bounded by its calls alone.
8. **Bounds on what a provider writes.** The reference passed the model's text on whole and sent every turn back as written. Here an answer is clipped to 20,000 characters, and a turn over 40,000 characters as sent back is a provider failure, metered, so a provider that ignores its output limit cannot inflate what a question is billed.

## Consequences

- **Search still works without Ask AI.** In the demo, offline, or with Ask AI off, a person uses the app's search and the user guide; Ask AI says it needs a connection and a provider key.
- **The cap holds the bill, not the rate limit.** One person can ask up to 100 questions a day, each up to 5 provider calls. The monthly cap and the overshoot bound above are the ceiling.
- **A leaked provider key** is replaced in Settings → System → Ask AI and revoked at the provider ([incident response](../runbooks/incident-response.md#leaked-secret)). The key opens only on the server and is never in a backup in plain text ([credential keys](../runbooks/credentials-key.md)).
- **The owner's privacy notice and terms need a sentence** about the provider, for the customer's lawyer to write ([privacy and terms](../privacy-and-terms.md)).

## Considered options

- **Scrubbing emails and phone numbers from record text before sending:** not done. It would never be complete, would suggest a guarantee the app cannot give, and is the owner's decision.
- **Reserving the cost of a call before making it:** rejected, as above.
- **Showing the provider's error text:** rejected; it can echo the key or the question.
- **Keeping questions and answers for review:** rejected; they would hold record text and possibly contact details, and the customer would then have to protect and purge them.
- **A tool that writes (create a problem report, close a task):** rejected; the records are appended by people who sign for them.
- **Letting a system administrator call any host with the key:** rejected; the key is bound to one provider and API address.

## Amendment, 2026-12-07: a member Ask AI would answer may learn whether it is on

The decision above says only a system administrator can change Ask AI's settings, and that still holds, as does their read of the status (`assistantSettings.status`: the address, model, prices, cap, spend and whether a key is saved). One answer is now open to a signed-in member whom admission would not refuse for their role: `assistantSettings.availability`. An aircraft-owner or board account, or one without read permission in a Flight Program, which admission always refuses, is told it is off, by the same rule (`roleRefusal` in `convex/programContext.ts`), so it is never shown a provider's name for a service it cannot use.

- **What an account admission lets through can learn.** `{ on: false }`, or `{ on: true, provider }` where `provider` is the provider's id, such as `anthropic` or `other`. That is all: that Ask AI is on, and which provider their questions go to. Not the API address (for "Other" too), the model, the prices, the cap, the spend, or whether a key is saved: "off" covers a switch that is off, no key, a key saved for another provider or address, and an address that is not a public https root, so it does not say which.
- **Why.** The sidebar used to read the status, which a member who is no administrator cannot, so it offered everyone but administrators an Ask AI button while Ask AI was off, and could not tell them where a question goes. It now offers the button and the disclosure only once the answer is on, and names the provider from its id. The disclosure is the line that tells a person what leaves the device, so it is shown before anything can.
- **"On" is what admission checks.** The answer is on exactly when a question would get past admission's role checks and its off checks (switched on, a key saved for the provider and API address in force, and that address a public https root), before any limit counts. A test asks both for each state and fails if they differ, and another asks both for each kind of account, so the sidebar never offers what the server would refuse for being off or for who is asking.
- **Same guards as other member reads.** It needs an active account with a current session ("An active account and session are required."), takes no Flight Program because the answer turns on the caller's role and never on which program they have open, and changes nothing. A signed-out, disabled or expired caller is refused before the settings row is read. A test pins the exact keys of both answers for each role.
- **What the device never does.** The sidebar calls only `availability` and never `status`; the Settings block calls `status` only for a system administrator. A device that is offline, in the demo, in an owner or board view, or without read permission asks nothing (the server answers off to those accounts all the same), and with no answer (loading, a failed call) the sidebar offers search only.
