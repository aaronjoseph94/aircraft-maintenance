# Error reports

> **In short:** when the app meets an error, the device sends a scrubbed report to the vendor's error reporting so the vendor can fix the fault. Personal data and record text are removed before it leaves the device, and the customer sets nothing up.

When the app meets an error on a device, it sends a report to the product vendor (the vendor below), so the vendor can find and fix the fault. Every install reports to the vendor's one Sentry project, and the customer sets nothing up. Before a report leaves the device, the app removes personal data and record text from it.

This page says what a report holds, what is removed, who receives it, how long it is kept and how one install's reports are deleted, and it carries two drafts for a lawyer. The vendor's set-up and operating steps are in the [monitoring runbook](runbooks/monitoring.md#sentry-browser-errors). A system administrator sees whether reporting is on under Settings → System → **Deployment status** ([Settings](wiki/Settings.md#system)).

This page covers the app in the browser only. Server errors from a customer's Convex deployment are not reported until that is decided (step 5 of the runbook covers only the vendor's own installs).

## What a report holds

| Part              | What is sent                                                                                                                                                                                                                                                                                                                                                   |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The error         | Its type (such as `TypeError`), how it was caught, and where in the app's code it happened: function names, file addresses, lines and columns. No values of the code's variables.                                                                                                                                                                              |
| Its message       | A message that starts with a call to the server keeps only the server function's name and the request id, then `[refusal]`. Otherwise only an error the browser or the JavaScript engine raises keeps its message, scrubbed as below; a refusal (a `Rejection`, or a `ConvexError` from the server) reads `[refusal]`, and every other message reads `[text]`. |
| The page          | Its address without query or fragment, with ids replaced: `/aircraft/:id/records`.                                                                                                                                                                                                                                                                             |
| The last 30 steps | Clicks: the element's tag, id and classes (`button.primary`), never its text, label or other attributes. Page changes and network requests: their addresses as above, with the request's method and status code. Console lines: their level only. Earlier errors since the page loaded: their type and message, scrubbed as above. Typing is not recorded.     |
| The device        | Browser name and version, operating system and version, and device model, from the browser's `User-Agent` header.                                                                                                                                                                                                                                              |
| A render error    | The React component stack: component names and code locations.                                                                                                                                                                                                                                                                                                 |
| The install       | `installId` (the install's Worker name), its environment (`production` or `staging`) and its release (the commit it was built from).                                                                                                                                                                                                                           |
| Bookkeeping       | The report's id and time, the Sentry library's name and version, and the ids that match the code to its source maps.                                                                                                                                                                                                                                           |

## What the app removes first

The scrubber (`src/data/errorScrub.ts`) builds each report afresh from the fields above; everything else is dropped. So these never leave the device:

- the user: name, email and account id (the app never names a user to Sentry);
- form values and typing, and request and response bodies;
- cookies, and every request header but `User-Agent`;
- the query string and fragment of every address;
- the values of the code's variables, and any extra data attached to an error;
- console messages, and the text of every error but a browser or engine error;
- every tag but `installId`, and every context but browser, operating system, device and the React component stack (so no language, locale or time zone).

In what it keeps, it replaces:

| Found                                                                                                                                     | Sent as                                                                     |
| ----------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| In a message: text in quote marks of any kind and length, from the first opening mark to the last closing one                             | `[value]`                                                                   |
| In a message: the text after `ConvexError:` or `Rejection:`                                                                               | `[refusal]`                                                                 |
| In a message: a `data:` address, up to the next space                                                                                     | its media type only (`data:image/png`), or bare `data:`                     |
| In a message: a web address                                                                                                               | its scheme and host only; the app's own `/assets/` files stay whole         |
| A `data:` address                                                                                                                         | its media type only, or bare `data:`                                        |
| In an address: a whole path segment that is a record id, a registration mark or a number, holds an email, or is longer than 64 characters | `:id`                                                                       |
| An email address, in the rest of a message, an address or a clicked element's id or class                                                 | `[email]`                                                                   |
| A UUID or a Convex record id, in the same places                                                                                          | `[id]`, also inside a longer address segment (`/files/report-[id].pdf`)     |
| A US registration mark (an N-number, 14 CFR 47.15), in the same places                                                                    | `[tail]`, also inside a longer address segment (`/aircraft/[tail]-logbook`) |
| 40 or more base64 characters (a file link's token, a sign-in token), in the same places                                                   | `[token]`                                                                   |

### Limits

The scrubber reads the shape of text, not its meaning, so some text can still pass:

- a browser or engine error that repeats a value without quote marks, such as `Cannot redefine property: <value>`;
- an error the app's own code raises under an engine error's type (such as `RangeError`), which keeps its message, scrubbed as above;
- a name, a work-order number or a non-US registration mark in an address segment or in a clicked element's id or class, unless it has an id's shape;
- the rest of a `data:` address in a message after a space the browser left unencoded;
- component names and code locations in the React component stack.

One report skips the scrubber: when the Sentry library itself fails while preparing a report, it sends a report of that failure instead. That report holds the library's own error message and code locations, the React version and Sentry's random trace ids, beside the page address, the last steps and the install tag, which are scrubbed as above. It counts in the same 10 a page load as any other report.

## Nothing else is sent

Error reports are the only thing that leaves the device, scrubbed as above apart from the one under [Limits](#limits). The app drops anything else the Sentry library builds before it reaches the network: no visit or session records, no counts of dropped reports, no performance data and no replays. The device's IP address reaches Sentry with each report, as with any internet request; the vendor's project is set not to store it.

## Who receives reports, and for how long

- **Who.** The vendor, in one Sentry project. Sentry stores the reports for the vendor in the data region the vendor chose when it created its Sentry organization, which cannot change afterwards. People with access to that organization can read them.
- **Route.** From the device straight to Sentry; the customer's servers take no part. Each install's Content-Security-Policy allows exactly that one Sentry host.
- **How many.** Errors are not sampled: fleets are small and errors rare. At most 10 reports are made per page load (each time the app is opened or reloaded), Sentry's own failure reports included, which limits how much one noisy device can send; a crash-and-reload loop, or many devices, can still send more. A report counts once, in the page load that makes it. One made offline waits on the device, already scrubbed, and is sent once the device is online again: in the same visit as soon as the connection returns, or at a later start, on top of that page load's own 10. At most 30 wait on a device; later ones are dropped. The reporting code is not part of the app's offline install: a device keeps a copy once it has started online with the app installed (the first visit only installs it). An error met offline before then may not be recorded.
- **How long.** Sentry keeps reports for the period of the vendor's Sentry plan ([retention](runbooks/monitoring.md#sentry-reports-by-install-and-retention)).
- **Switching off.** Reporting is on for every install the vendor deploys while the repository variable `VENDOR_SENTRY_DSN` is set; there is no switch for one install. Without a DSN in the install config (development, tests), the app loads no Sentry code.

## Deleting one install's reports

Each report carries its install's `installId`, so the vendor can list and delete one install's reports ([steps](runbooks/monitoring.md#sentry-reports-by-install-and-retention)). Sentry groups the same error from several installs into one issue, so deleting an install's issues also deletes other installs' reports of those errors. Whatever is not deleted by hand goes at the end of the retention period.

## Privacy notice wording

### Draft for legal review: not for use until a lawyer has approved it

The app shows this paragraph, as an "Error reports" section, after the privacy notice on its privacy page, published or not, labelled "Draft wording, pending legal review" until it is approved ([Privacy notice and terms of use](privacy-and-terms.md)). The customer does not add it. The vendor fills in the placeholders.

> **Error reports.** When `<app name>` meets an error on your device, it sends an error report to `<vendor name>`, which supplies and maintains the software for `<customer name>`, so that `<vendor name>` can find and fix the fault. A report describes the error, the screen it happened on and the last steps taken in the app before it (such as which button was pressed), and names your browser, operating system and device model. The app is designed to remove your name, email address and user account, anything typed into a form, and the text of records before a report leaves your device. The app sends nothing else to `<vendor name>`: no record of your visits, no performance data and no recordings of your screen. Reports are stored for `<vendor name>` by its error-tracking service, Sentry, in `<Sentry data region>`, and deleted after `<retention period>`. Your device's IP address reaches Sentry with each report, and Sentry is set not to store it.

## Customer agreement note

### Draft for legal review: not for use until a lawyer has approved it

The point the customer agreement covers. Fill in the placeholders.

> **Error reports.** The software sends error reports from devices that use the customer's install to the vendor's error-tracking service, Sentry, as described in `<reference to the error-report description>`. The vendor processes those reports for the customer under this agreement, to find and fix faults in the software. The vendor keeps them with Sentry in `<Sentry data region>` for `<retention period>`, and deletes the reports of the customer's install `<on the customer's request, or when this agreement ends>`. Error reports are separate from the customer's maintenance records, which stay in the customer's own accounts; error reporting is designed to carry no record content.

## Facts to settle before either draft is used

**What the workflows check.** First-time setup and Deploy an install refuse a customer install (not staging or the demo) until `VENDOR_LEGAL_FACTS` in `src/domain/legalTemplates.ts` is marked `approved` and names the vendor, the Sentry data region and the retention period. A fact that is empty, or holds only spaces or invisible characters (zero-width, joiners, bidi controls), counts as missing. So does a fact that contains `<…>` or `[[…]]` anywhere, even one a real fact might hold, such as an email address in angle brackets: the check fails closed. Their step "Require approved error-report wording" names each problem and the fact it concerns, never the fact's value. A test keeps `approved` in step with the privacy wording's heading above.

**What they cannot check.** The gate trusts the commit: it cannot tell whether a lawyer really approved the wording, whether the facts are true, or whether the Sentry settings match them. It does not look at the customer agreement note, whose approval is separate. Before marking the wording approved, the vendor confirms every point below by hand. The Sentry IP setting and the customer agreement note's approval are checklist items no workflow checks.

- `<vendor name>`: the vendor's name, as the paragraph should show it.
- `<Sentry data region>`: the US or the EU, chosen once when the vendor's Sentry organization is created.
- `<retention period>`: 30 days on Sentry's Developer plan, 90 days on its Team and Business plans; another period needs an Enterprise contract.
- **Prevent Storing of IP Addresses** is on in the vendor's Sentry project ([monitoring](runbooks/monitoring.md#sentry-browser-errors), step 1). Until it is, what this page and the privacy draft say about IP addresses is false.
- "Is designed to remove" and "designed to carry no record content" rest on the scrubber, whose gaps are listed under [Limits](#limits).
- There is no way for one customer to turn error reporting off in this version.
- Server errors from the customer's Convex deployment are not reported until that is decided, and neither draft covers them.
