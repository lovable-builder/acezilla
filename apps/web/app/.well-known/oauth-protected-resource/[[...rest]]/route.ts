import { cors, json, siteOrigin } from "@/lib/mcp/oauth";

/** OAuth protected-resource metadata for the MCP server (RFC 9728): where Claude signs in. */
export function GET(req: Request) {
  const o = siteOrigin(req);
  return json({ resource: `${o}/api/mcp`, authorization_servers: [o], bearer_methods_supported: ["header"], scopes_supported: ["acezilla"], resource_name: "acezilla" });
}
export const OPTIONS = () => new Response(null, { status: 204, headers: cors });
