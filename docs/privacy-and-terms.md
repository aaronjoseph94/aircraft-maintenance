# Privacy notice and terms of use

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

## Before a customer release

The vendor releases to a customer install only once a lawyer has approved the
error-report paragraph. The staging and demo installs may run with the draft.
