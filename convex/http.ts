/**
 * Responsibility: The deployment's HTTP routes: Convex Auth's, the
 *   short-lived file links and the public branding.
 * Layer: Server. Convex HTTP router; who may receive a file link is decided
 *   in convex/fileLinks, what the public may read in convex/publicHttp.
 * Dependencies: convex/server, ./auth, ./fileTokens, ./publicHttp.
 */
import { httpRouter } from "convex/server";
import { auth } from "./auth";
import { FILE_LINK_PATH, preflight, serve } from "./fileTokens";
import { addPublicRoutes } from "./publicHttp";

/**
 * The HTTP routes Convex serves: Convex Auth's sign-in, file links and the
 * public branding.
 */
const http = httpRouter();
auth.addHttpRoutes(http);
http.route({ pathPrefix: FILE_LINK_PATH, method: "GET", handler: serve });
http.route({
  pathPrefix: FILE_LINK_PATH,
  method: "OPTIONS",
  handler: preflight,
});
addPublicRoutes(http);
export default http;
