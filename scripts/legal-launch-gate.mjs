/**
 * Responsibility: Refuses a customer release while the error-report wording
 *   every privacy notice shows waits for a lawyer's approval or its facts.
 * Layer: Script. A launcher run by Deploy an install; it reads the commit's
 *   own facts and changes nothing.
 * Dependencies: node:url, scripts/importBundle.mjs,
 *   src/domain/legalTemplates.ts.
 *
 * The facts are bundled from the commit being deployed, so the gate judges
 * exactly the wording that release ships. Run `npm ci` first. Exits 1, with
 * one problem per line on stderr, while any problem remains.
 */
import { fileURLToPath } from "node:url";
import { importBundle } from "./importBundle.mjs";

const { legalLaunchProblems, VENDOR_LEGAL_FACTS } = await importBundle({
  entryPoints: [
    fileURLToPath(new URL("../src/domain/legalTemplates.ts", import.meta.url)),
  ],
});
const problems = legalLaunchProblems(VENDOR_LEGAL_FACTS);
for (const problem of problems) console.error(problem);
process.exitCode = problems.length ? 1 : 0;
