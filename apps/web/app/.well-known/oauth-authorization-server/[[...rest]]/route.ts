import { cors, json, metadata, siteOrigin } from "@/lib/mcp/oauth";

/** OAuth authorization-server metadata (RFC 8414) for Claude's connector sign-in. */
export const GET = (req: Request) => json(metadata(siteOrigin(req)));
export const OPTIONS = () => new Response(null, { status: 204, headers: cors });
