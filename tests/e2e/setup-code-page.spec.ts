/**
 * Responsibility: Pins the setup-code page in a real browser: opened offline
 *   from a saved file, its policy lets its own script run, and it makes a
 *   code and fingerprint while requesting nothing.
 * Layer: Test. Playwright spec against docs/guide/setup-code.html as a file;
 *   it needs neither the build's server nor a backend.
 * Dependencies: @playwright/test, node:crypto, node:path, node:url.
 *
 * scripts/setupCodeGenerator.test.ts pins the policy's hashes to the inline
 * text; only a browser shows that it accepts them and that Web Crypto runs
 * on a page opened from a file.
 */
import { createHash } from "node:crypto";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { test, expect } from "@playwright/test";

const PAGE_URL = pathToFileURL(path.resolve("docs/guide/setup-code.html")).href;
const CODE_SHAPE = /^[0-9A-HJKMNP-TV-Z]{5}(-[0-9A-HJKMNP-TV-Z]{5}){4}$/;

test("makes a code and its fingerprint offline from a saved file, requesting nothing", async ({
  page,
  context,
}) => {
  await context.setOffline(true);
  const requests: string[] = [];
  const problems: string[] = [];
  page.on("request", (request) => requests.push(request.url()));
  page.on("console", (line) => {
    if (line.type() === "error") problems.push(line.text());
  });
  page.on("pageerror", (error) => problems.push(error.message));
  await page.goto(PAGE_URL);
  await expect(page.getByRole("alert")).toBeHidden();
  await page.getByRole("button", { name: "Make a setup code" }).click();
  const code = (await page.locator("#code").textContent()) ?? "";
  expect(code).toMatch(CODE_SHAPE);
  await expect(page.locator("#fingerprint")).toHaveText(fingerprintOf(code));
  await expect(
    page.getByRole("button", { name: "Make a setup code" }),
  ).toBeHidden();
  expect(requests).toEqual([PAGE_URL]);
  expect(problems).toEqual([]);
  expect(page.url()).toBe(PAGE_URL);
  expect(
    await page.evaluate(() => localStorage.length + sessionStorage.length),
  ).toBe(0);
});

// The same digests as src/domain/setupCode.ts, from Node's own SHA-256.
function fingerprintOf(code: string): string {
  const plain = code.replace(/-/g, "");
  const digest = (text: string) =>
    createHash("sha256").update(text).digest("base64url");
  return `sc1.${digest(`selector|${plain.slice(0, 15)}`)}.${digest(`code|${plain}`)}`;
}
