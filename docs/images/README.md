# Documentation screenshots

The pictures in this folder illustrate the README and the guides in `docs/`. Every one shows the **demo**: fictional aircraft, people and records kept in the browser, never a real install's data.

## Retake them

```sh
npm run docs:screenshots
npm run docs:screenshots -- --port 4469 --only overview.png,alerts.png
```

The command builds the app into a temporary folder, serves it as a demo-only install, and replays the steps listed for each picture in [`scripts/screenshots/docs-shots.json`](../../scripts/screenshots/docs-shots.json) with Playwright. Desktop pictures are 1280 × 800 CSS pixels and phone pictures 390 × 844, both at device scale factor 2. A picture over 400 KB is re-encoded with a 256-colour palette. The sign-in picture switches the served install to one that names a backend (`scripts/screenshots/install-sign-in.json`, a loopback address nothing listens on), since a demo-only install opens without sign-in.

`CHROMIUM_PATH` names the browser; without it the script uses `/opt/pw-browsers/chromium` when that exists, else Playwright's own browser. The user-guide pictures in `docs/wiki/images/` and `docs/previews/` come from the same script with its default list, `scripts/screenshots/shots.json`.

**Retake the pictures whenever a screen they show changes**, and check each new picture before committing it: demo data only, no real names, addresses, keys or tokens, and no customer branding.

## Known gap

The demo's tail numbers (N206DF, N208DF and N182DF) have not yet been checked against the FAA aircraft registry. If any turns out to be assigned to a real aircraft, change it in the demo seed (`src/data/demo.ts`) and retake every picture with the script.
