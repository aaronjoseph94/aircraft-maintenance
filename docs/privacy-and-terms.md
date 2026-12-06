# Privacy notice and terms of use

> **In short:** each install publishes its own privacy notice and terms of use as numbered versions. The app ships only an outline for the customer's lawyer and the vendor's error-report paragraph, and the customer organization is responsible for the wording.

Each install publishes its own privacy notice and terms of use. The customer
organization is responsible for what they say, so the app ships no legal
wording of its own: only an outline for the customer's lawyer, and the
vendor's error-report paragraph.

## What each text is

- The **privacy notice** says what personal information the install keeps and
  why.
- The **terms of use** set the rules for using the install. "Terms" alone means
  the terms of use.

Each is a numbered series of versions. A new version is added, and the earlier
ones stay as they were.

## Who publishes them

Only a system administrator can publish a version; the server refuses everyone
else. Each version needs a note saying what changed, and both the version and
the note go in the change history. A version is refused while it still holds a
`[[placeholder]]`, so the shipped outline, which is all placeholders, cannot be
published as it is.

A text is plain text: `#` and `##` start headings, a blank line starts a
paragraph, and `- ` starts a bullet. An `https:` or `mailto:` address becomes a
link. Anything else, HTML and other Markdown included, shows as typed.

A version is also refused while the text or its note holds a hidden or control
character: the reading-direction controls and marks (U+202A to U+202E, U+2066 to
U+2069, U+200E, U+200F and U+061C), the zero-width space, word joiner and
byte-order mark (U+200B, U+2060 and U+FEFF), the line and paragraph separators
(U+2028 and U+2029), control characters other than tab and line breaks, and
broken surrogate halves. These are invisible, yet they can make a link show one
address and open another. The zero-width non-joiner and joiner (U+200C and
U+200D) are allowed: Persian, Indic and other scripts and emoji sequences need
them, and they reorder nothing. The refusal names the lines, counted as typed.
The pages drop any such character when they show a text, and the stored text is
never changed.

The limits are 40,000 characters for a text and 500 for its note, counted as
a reader would: an emoji is one character.

### The editor

System administrators publish from **Settings → Organization → Privacy and
terms**. The block shows each text's current version, date and publisher, or
"Not published (the shipped text is a draft)".

- **Edit privacy notice** or **Edit terms of use** opens the editor on the
  current version, or on the shipped outline when none is published.
- **Fill in organization details** replaces the organization's placeholders
  (name, address, contact email and phone, website) with the details saved
  under **Details**. Other placeholders stay for the lawyer's wording.
- The editor lists the placeholders and hidden characters left as they
  change, with **Remove hidden characters**, and keeps **Publish version N**
  off until none are left and **What changed** is filled in.
- The preview below the text is the reader's page; under the privacy notice
  it shows the error-report section, which the editor cannot change.
- The draft stays on this device, for the administrator who wrote it only,
  until it is published. It is cleared at sign-out and when the session ends.
  The block marks a text with "Unpublished draft on this device".
- A draft that started from any version but the newest says so, for example
  when another administrator has published since, or the install was reset
  to fewer versions. **Review the differences** lists the lines only the
  newest version or only the draft holds, and **Start from version N** or
  **Keep my draft** comes before publishing over it.

Publishing needs a connection; offline the block says "Reconnect to publish."
Offline the editor opens only a draft already kept on the device, and
**Review the differences** and **Start from version N** wait for the
connection. Just after a publish, the Edit buttons wait until the new version
is listed. In the demo the editor opens on the outline, and publishing is off.

## Where people read them

| Where                                                | Who                                                     |
| ---------------------------------------------------- | ------------------------------------------------------- |
| `/privacy` and `/terms`, before sign-in              | Anyone who can reach the install                        |
| Links under the sign-in and setup screens            | Anyone, once that text is published                     |
| `/privacy` and `/terms` inside the app               | Every signed-in view, owners and board members included |
| **About these records**, under **Privacy and terms** | Every signed-in view: each text's version and date      |

Until a text is published, its page says that the organization has not
published it yet, and sign-in and setup show no link to it. About these records
says "Not published yet".

The pages always show the current version, so they need a connection: offline
they ask the reader to connect, rather than show a copy that may be out of
date. A page that cannot load the text says so and offers Try again; it never
claims the text is unpublished. They never say who published a version.

In the demo, each page shows the shipped outline under the notice "Demo: an
install's administrator publishes its own."

## The error-report section

The privacy notice is always followed by an **Error reports** section, also
while the notice itself is not published. It is the vendor's paragraph from
[Error reports](error-reports.md#privacy-notice-wording), with the install's
name and the organization's name filled in. It describes a product fact the
customer cannot switch off, so the customer cannot edit or remove it.

Until a lawyer approves the paragraph, the section is labelled "Draft wording,
pending legal review", and the facts the vendor has not settled yet show as
their placeholders (`<vendor name>`, `<Sentry data region>`,
`<retention period>`).

## Ask AI

Ask AI is off until a system administrator switches it on. While it is on,
each question a person asks, and the record text the app needs to answer it,
go to the provider the organization chose, using a key the organization owns.
The app keeps no question or answer. What the provider keeps, and for how long,
is set by the organization's own terms with that provider
([ADR-0024](adr/0024-ask-ai-sends-questions-to-an-outside-provider.md)). The
shipped outline does not mention Ask AI, so the organization's lawyer adds it to
the privacy notice before it is switched on.

## Before a customer release

The vendor releases to a customer install only once a lawyer has approved the
error-report paragraph. The staging and demo installs may run with the draft.

**First-time setup** and **Deploy an install** enforce this: for a customer
install, their step "Require approved error-report wording" stops the run
before anything is deployed while the paragraph is not approved or any of its
facts is unsettled, and names each one. It reads the facts of the commit the
run checked out, so approving the wording is a reviewed change to
`docs/error-reports.md` and `src/domain/legalTemplates.ts`, merged to `main`
([facts to settle](error-reports.md#facts-to-settle-before-either-draft-is-used)).
