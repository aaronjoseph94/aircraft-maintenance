/**
 * Responsibility: Changes what /config.json answers on the browser tests'
 *   server, and ages the Worker's edge cache, through serve-dist's /__install
 *   control endpoint.
 * Layer: Test. Playwright fixture; never shipped.
 * Dependencies: @playwright/test, zod (types), src/domain/installConfig.ts,
 *   worker/installConfig.ts.
 *
 * The server is shared by every spec, so a spec that changes it resets it
 * after each test (test.afterEach).
 */
import type { APIRequestContext } from "@playwright/test";
import type { input } from "zod";
import type { installConfigSchema } from "../../src/domain/installConfig";
import type { WorkerVars } from "../../worker/installConfig";

const CONTROL_PATH = "/__install";
// serve-dist marks its own answers, so a server started without --install,
// whose single-page fallback answers any path, is never taken for one.
const CONTROL_HEADER = "x-install-control";

/**
 * What the server should answer: an install config, which the server checks
 * against the schema, or raw Worker variables, which reach the Worker as
 * they are (invalid ones give its settings error).
 */
export type InstallChange =
  { config: input<typeof installConfigSchema> } | { vars: WorkerVars };

/**
 * Makes /config.json answer `change` until {@link resetInstall}.
 *
 * @param request - The test's request context, on the server's base URL.
 * @param change - The config or variables to serve.
 * @throws Error naming the status and the server's refusal when the change
 *   is refused, or when the server has no control endpoint.
 */
export async function setInstall(
  request: APIRequestContext,
  change: InstallChange,
): Promise<void> {
  await control(request, change);
}

/**
 * Makes /config.json answer the install the server started with.
 *
 * @param request - The test's request context, on the server's base URL.
 * @throws Error as {@link setInstall} does.
 */
export async function resetInstall(request: APIRequestContext): Promise<void> {
  await control(request, { reset: true });
}

/**
 * Ages every copy in the Worker's edge cache by `seconds`, standing in for
 * time a spec cannot wait, such as the branding's fresh copy expiring.
 *
 * @param request - The test's request context, on the server's base URL.
 * @param seconds - A whole number of seconds, above 0.
 * @throws Error as {@link setInstall} does.
 */
export async function ageEdgeCache(
  request: APIRequestContext,
  seconds: number,
): Promise<void> {
  await control(request, { ageEdgeCache: seconds });
}

async function control(
  request: APIRequestContext,
  body: InstallChange | { reset: true } | { ageEdgeCache: number },
): Promise<void> {
  const response = await request.post(CONTROL_PATH, { data: body });
  if (response.ok() && response.headers()[CONTROL_HEADER] === "1") return;
  throw new Error(
    `${CONTROL_PATH} answered ${response.status()}: ${await response.text()}`,
  );
}
