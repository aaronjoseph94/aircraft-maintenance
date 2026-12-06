# Larger text, term tips and the Glossary

> **In short:** larger text, term tips and the Glossary page make the app easier to read; none of them changes a record. The keyboard shortcuts are gone.

Features that make the app easier to read. None of them changes a record.

## Larger text

**Settings → This device → Larger text** makes the whole interface about a fifth larger (118%): text, buttons, fields and tap targets together, for older eyes and gloved hands. Like the theme, it is kept on this device only (`localStorage` key `mr-large-text`) and applied before the first paint, so a reload never flashes the normal size.

The app's sizes are in pixels, so the setting uses CSS zoom on the page rather than a larger root font size. The layout breakpoints still read the real screen width. The top bar steps down by its own width, which larger text shrinks too: first the group icons go, then the **Log flight** word (still the button's name for screen readers), then the carets and the wordmark (the **Overview** button is the same link); every group's name and every control stays. Key figures, figure labels, component group headers and the phone top bar's product name break only between words; a single word too wide for its box ends in an ellipsis. With normal text a figure's label stays on one line, ending in an ellipsis where it does not fit, so the values in a row sit level. On tablets and desktops larger text never squeezes text to a letter a line: the inspections table keeps its three columns only while the due column gets 200 px (otherwise each row's actions move under it), key figures put fewer tiles in a row rather than narrow one below 128 px, the Overview's readiness card keeps 224 px, and the maintenance calendar moves its undated list under the month and keeps each day 84 px wide, scrolling the month inside its card on a tablet with larger text. Every route is checked at phone and tablet sizes with larger text on and off (`tests/e2e/responsive.spec.ts`), those labels word by word on phones (`tests/e2e/phone-accessibility.spec.ts`), and these screens word by word from 760 to 1440 px (`tests/e2e/desktop-whole-words.spec.ts`).

## Term tips

Some aviation words on the key screens are underlined with dots: **Hobbs** and **Tach** in the aircraft detail and the flight form, **deferred** and **MEL** on Discrepancies, **FAA** and **ADs** on Airworthiness directives. Tapping one, or pressing Enter or Space on it, opens a one- or two-sentence explanation; Escape, a tap elsewhere or scrolling closes it. **See all terms** opens the Glossary at that word (in a new tab when the tip is inside a dialog, so a half-filled form is not lost). Only the first occurrence on a screen carries a tip.

## Glossary

**Glossary**, in the Manage menu's **Records** column (the only Manage link besides Board view for owners and board members), explains every term a reader outside aviation meets in the app: abbreviations with their long forms, record-keeping words, the status words (Airworthy, Due soon, Grounded, Overdue, Held for review) and two roles, Owner and Flight Program administrator; it has no entries for Pilot, Board member or System administrator, and an old link to a removed term, such as `/glossary#term-pilot`, simply opens the Glossary with nothing opened or highlighted. Every signed-in role reaches it, owners and board members included, and it works offline.

- **Search** marks the matched words in each term and definition, and a count beside the box says how many terms match.
- **Topic chips** (Aircraft & records, Inspections & limits, People & roles, Flying, Using the app) show how many terms each holds and narrow the list to one topic. A search or topic shows the matching terms in one grid; with neither, the terms sit under A to Z headings.
- **The A to Z bar** sticks under the top bar, scrolls sideways on a phone and marks the letter being read. Letters with no terms are faded and do nothing.
- **Term cards** show the definition at once. Clicking a card's term, or pressing Enter on it, opens it to show **Related terms** (the terms its definition links to and the terms whose definitions link to it), its topic and **Copy link**. Copy link puts the term's address on the clipboard, or shows it selected where copying is not allowed. Arrow keys move between cards; Home and End go to the first and last.
- Each term has an address (`/glossary#term-mel`). Opening one, from a term tip, a definition link or a related term, clears the search and topic, opens that card, scrolls to it, focuses it and highlights it.

The text comes from one typed module, `src/domain/glossaryTerms.ts`, written for lay readers and kept consistent with [GLOSSARY.md](../GLOSSARY.md). Its tests require a definition of at most two sentences for every entry, a topic for every entry, no duplicate terms, links only to entries that exist, and a definition for every term a screen explains. The topic counts, related terms and search marks are rules in `src/domain/glossaryExplore.ts`, with their own tests.

## Keyboard shortcuts (removed)

The single-key shortcuts are gone: **/** no longer moves to the search box, **N** no longer opens the flight form, **?** no longer lists shortcuts, and the footer no longer says "Press ? for keyboard shortcuts". Click or tab to a search box instead, and use **Log flight** in the top bar (on a phone, in the bottom bar). Escape still closes dialogs and menus, and the menus still move with the arrow keys.
