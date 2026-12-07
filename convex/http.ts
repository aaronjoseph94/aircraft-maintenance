/**
 * Responsibility: The deployment's HTTP routes: Convex Auth's, the
 *   short-lived file links, the public branding and the MCP endpoint.
 * Layer: Server. Convex HTTP router; who may receive a file link is decided
 *   in convex/fileLinks, what the public may read in convex/publicHttp, who
 *   may call the MCP endpoint in convex/mcp.
 * Dependencies: convex/server, ./auth, ./fileTokens, ./mcp, ./publicHttp,
 *   src/domain/mcpTokens.
 */
import { httpRouter } from "convex/server";
import { auth } from "./auth";
import { FILE_LINK_PATH, preflight, serve } from "./fileTokens";
import { refuseMethod, serve as serveMcp } from "./mcp";
import { addPublicRoutes } from "./publicHttp";
import { MCP_PATH } from "../src/domain/mcpTokens";

/**
 * The HTTP routes Convex serves: Convex Auth's sign-in, file links, the
 * public branding and the MCP endpoint.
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
http.route({ path: MCP_PATH, method: "POST", handler: serveMcp });
http.route({ path: MCP_PATH, method: "GET", handler: refuseMethod });
http.route({ path: MCP_PATH, method: "DELETE", handler: refuseMethod });
export default http;
