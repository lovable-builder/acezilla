import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { mcpUser } from "@/lib/mcp/auth";
import { registerTools } from "@/lib/mcp/tools";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

/**
 * acezilla's MCP server (Streamable HTTP, stateless) for Claude and Claude Code. Sign in with a personal key
 * (Settings → Connections → Claude) or through OAuth (claude.ai connectors). No key: 401 pointing to the OAuth metadata.
 */
const origin = (req: Request) => process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "") || new URL(req.url).origin;

async function handle(req: Request): Promise<Response> {
  const user = await mcpUser(req);
  if (!user) {
    return new Response(JSON.stringify({ error: "invalid_token", error_description: "Sign in to acezilla (OAuth) or send a personal key as Bearer." }), {
      status: 401,
      headers: { "Content-Type": "application/json", "WWW-Authenticate": `Bearer resource_metadata="${origin(req)}/.well-known/oauth-protected-resource"` },
    });
  }
  const server = new McpServer({ name: "acezilla", version: "1.0.0" }, {
    instructions: "acezilla is the user's trend and sales intelligence for their shops (Poland and Germany: Allegro, WooCommerce, Amazon, AliExpress). Start with list_workspaces. For product discovery use find_opportunities, coming_from_abroad, trend_radar, everything_charts and best_sellers; for one keyword use market_research; for anything else describe_data then query_table. Actions only start acezilla's own reads (scanner, Firecrawl within the monthly budget): nothing is ever written to Allegro, a shop or an ad platform.",
  });
  registerTools(server, user);
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  return transport.handleRequest(req);
}

export const POST = handle;
// Stateless server: no server-to-client stream. A GET used to hold a function open for 300 s doing nothing; the spec allows 405.
export const GET = () => new Response(JSON.stringify({ error: "method_not_allowed", error_description: "This MCP server is stateless: use POST." }), { status: 405, headers: { "Content-Type": "application/json", Allow: "POST, DELETE" } });
export const DELETE = handle;
