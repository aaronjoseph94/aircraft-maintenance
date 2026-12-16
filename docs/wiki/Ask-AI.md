# Ask AI

[User guide](Home.md)

**Ask AI** is the speech-bubble button in the top bar, just before the alerts
bell. It opens a sidebar on the right that does two things: it searches the
records already on your device as you type, and, when a system administrator
has switched it on, it answers a written question about using the app or
about your own records.

On a screen 1200 pixels wide or more, the sidebar stays open beside the page
while you move between screens, and the page keeps working. On a narrower
screen it covers part of the page, and on a phone all of it. Where it covers
the page, the page is dimmed and waits: Tab and Shift+Tab move only between the
sidebar's own controls, and a screen reader reads only the sidebar until you
close it. The top bar stays bright and working above the dimmed page (a phone's
sheet covers it), so choosing **Ask AI** there again closes the sidebar, and
choosing a screen there closes it too. You can also click the dimmed page or
choose the close button. Escape closes it wherever focus is, except on the top
bar or in a menu or dialog it opened, where Escape belongs to that part: from
the bar, choose **Ask AI**. Beside the page (1200 pixels or wider), Escape
closes the sidebar only while focus is inside it. However it closes, focus
returns to the Ask AI button. Turning a phone sideways, or resizing a window
past the phone layout, keeps the sidebar open with what you typed. Closing it
clears the question, the answer and the results; nothing is kept on the device.

## Search your records

**What this is for:** to find a record without knowing which screen holds it.

1. Choose **Ask AI** in the top bar.
2. Type at least two letters in **Search or ask a question**.
3. Choose a result to open it. Its kind (aircraft, work order and so on)
   shows above its title. Where the sidebar covers the page it closes so you
   can see the record; beside the page it stays open.

Search finds aircraft, work orders, job cards, problem reports, inspections,
ADs, components, stock and manuals by any words they contain, in any order,
and lists the best 12. It reads only the copy on your device, so it works
offline and in the demo, finds only what you can already see, and sends
nothing anywhere.

## Ask a question

**What this is for:** a quick answer such as "Which aircraft have items due
soon?" or "How do I defer a problem report?"

1. Type the question, up to 2,000 characters.
2. Read the line beside the button. It says where the question goes: "Ask AI
   sends your question, and the record details needed to answer it, to
   Anthropic. Answers can be wrong: check the record." The provider is the one
   your system administrator chose. For a provider that is not on the list, the
   line says "the AI provider your administrator set up".
3. Choose **Ask AI**. The answer appears above the results.

The button and that line appear only once the app has asked the server and
heard that Ask AI is on, so everyone who may ask sees the same thing, whether
or not they are a system administrator. Until the server answers, or if it
cannot be reached, you see search only.

Pressing Enter does not send the question. It moves to the first search
result, so a question leaves the device only when you choose **Ask AI**. The
button waits until the answer arrives, so a second click sends nothing more.

The answer is plain text. A link or a bit of markup in it shows as the
characters it is made of, and nothing in an answer opens or runs.

### What Ask AI can read

For each question it can look up only these, for the Flight Program you are
working in and only what your own screens would show:

- The user guide and the glossary.
- The list of aircraft, with whether each is OK to fly and why not.
- One aircraft's status, its open problem reports and its overdue or due-soon
  items.
- What is due, for one aircraft or all of them.
- A search of aircraft, work orders, job cards, problem reports, inspections,
  ADs, components, stock and manuals.
- One work order: its status, dates, scope and work items.
- Stock levels and locations, for administrators only.

It reads no costs, vendors, phone numbers, email addresses, certificate or
licence numbers, tracking positions, files or photos. Record text goes as the
person typed it, clipped to 280 characters, so a name or a phone number typed
into a free-text field can reach the provider when a question brings that
record up.

### What it cannot do

Ask AI only reads. It cannot create, change or delete anything; it tells you
which screen to use instead. It never decides whether an aircraft may fly.
Answers can be wrong, so check the record. Airworthiness rests with the
certificated mechanic or inspector, and the signed paper logbook is the
maintenance record (14 CFR 91.417).

Questions and answers are not saved anywhere, in the app or on your device.
The app counts only how many questions were asked and what they cost, for the
monthly budget below.

### Limits

| Limit              | Value                                                                                                                 |
| ------------------ | --------------------------------------------------------------------------------------------------------------------- |
| Each person        | 20 questions an hour and 100 a day. The day starts again at 00:00 UTC. A refused question does not count              |
| A question         | 2,000 characters                                                                                                      |
| The monthly budget | Set by a system administrator, $0 to $200, $25 until changed. It is for the whole install and starts again on the 1st |

### Who can ask

People who may read the active Flight Program, and system administrators.
Aircraft owners can search but not ask: asking sends record text out, and
their access is read-only. A member whose only group is a retired board group
has no read access, so they cannot ask either. Asking needs a connection, and a
system administrator must have switched Ask AI on with the provider's key.
Anyone who may ask can learn that Ask AI is on and which provider it uses, and
nothing more about how it is set up. The server tells an aircraft owner, or
a member without read access, that it is off.

### Messages

| Message                                                                                                  | Why                                                           |
| -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| "Ask AI needs a connection and a provider key from a system administrator. Search still works."          | You are offline or in the demo                                |
| "Ask AI is not available with your access. Search still works."                                          | An owner's portal, or no read permission                      |
| "Ask AI is not set up. A system administrator can switch it on in Settings → System."                    | It is off, or has no key for the chosen provider              |
| "You've asked Ask AI 20 questions this hour. Try again later."                                           | The hourly limit                                              |
| "You've asked Ask AI 100 questions today. Try again tomorrow."                                           | The daily limit                                               |
| "This month's Ask AI budget is used up; it resets on 1 January."                                         | The monthly budget is spent (the month named is the next one) |
| "This month's Ask AI budget ran out before the answer was finished."                                     | The budget ran out while a question was being answered        |
| "The Ask AI provider refused its key. A system administrator can update it in Settings → System."        | The saved key no longer works                                 |
| "The Ask AI provider is busy. Try again in a minute."                                                    | The provider is overloaded or limiting requests               |
| "Ask AI could not reach its provider. Try again later."                                                  | Any other provider failure                                    |
| "(The answer was cut short.)"                                                                            | The answer reached its length limit                           |
| "This month's Ask AI budget is over 80% used; a system administrator can raise it in Settings → System." | Under an answer, once spend reaches 80% of the monthly budget |

The provider's own error text is never shown, since it can repeat the key or
the question.

## Set it up

System administrators set Ask AI up in
[Settings → System → Ask AI](Settings.md#ask-ai): the provider, the model, the
monthly budget and prices, and the provider's key. Why it works this way, and
exactly what leaves the install, is in
[ADR-0024](../adr/0024-ask-ai-sends-questions-to-an-outside-provider.md).
