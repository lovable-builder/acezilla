import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextFetchEvent, type NextRequest } from "next/server";
import { clerkMiddleware } from "@clerk/nextjs/server";

// Public: legal pages (platform reviews need them) and the cron endpoint (it checks its own secret).
// `/api/mcp` is the MCP server for Claude (Bearer key or OAuth token); `/.well-known` and `/api/oauth` are its OAuth endpoints.
const PUBLIC = ["/api/mcp", "/.well-known", "/api/oauth", "/privacy", "/terms", "/data-deletion", "/api/cron", "/api/ingest", "/api/connect/woocommerce/pair", "/api/connect/woocommerce/events", "/auth/callback", "/auth/clerk", "/forgot-password", "/robots.txt", "/sitemap.xml", "/manifest.webmanifest", "/opengraph-image", "/twitter-image"];

async function guard(req: NextRequest) {
  const path = req.nextUrl.pathname;
  // Decide before touching the auth server: public pages must not pay for a network round trip.
  if (PUBLIC.some((p) => path === p || path.startsWith(`${p}/`))) return NextResponse.next();
  // Next suffixes generated share-image routes (e.g. /opengraph-image-ab12cd), so match them by prefix.
  if (path.startsWith("/opengraph-image") || path.startsWith("/twitter-image")) return NextResponse.next();
  // The landing page is for everyone, signed in or not: a static page with no network call.
  if (path === "/") return NextResponse.next();

  let res = NextResponse.next({ request: req });
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll: () => req.cookies.getAll(),
        setAll: (list) => {
          list.forEach(({ name, value }) => req.cookies.set(name, value));
          res = NextResponse.next({ request: req });
          list.forEach(({ name, value, options }) => res.cookies.set(name, value, options));
        },
      },
    },
  );
  // getClaims validates the JWT signature; do not trust getSession() on the server.
  const { data } = await supabase.auth.getClaims();
  const signedIn = !!data?.claims;
  const isAuthPage = path.startsWith("/login");
  // Signing in returns to the page you came for (e.g. Claude's "Allow acezilla" page), never to another site.
  const next = (to: string | null) => (to && to.startsWith("/") && !to.startsWith("//") ? to : "/dashboard");
  if (!signedIn && !isAuthPage) return NextResponse.redirect(new URL(path === "/dashboard" ? "/login" : `/login?next=${encodeURIComponent(path + req.nextUrl.search)}`, req.url));
  if (signedIn && isAuthPage) return NextResponse.redirect(new URL(next(req.nextUrl.searchParams.get("next")), req.url));
  return res;
}

// Clerk is the front door (Google, e-mail codes, password reset). It runs only where a Clerk session is read: the sign-in pages,
// /auth/clerk and sign-out. The app itself is guarded by the Supabase session that /auth/clerk issues, so every other click
// (pages, prefetches, server actions) skips Clerk and its handshake redirects.
const CLERK_PATHS = ["/login", "/auth/clerk", "/auth/signout", "/forgot-password", "/reset-password", "/sso-callback"];
const withClerk = clerkMiddleware(async (_auth, req) => guard(req));
export default function middleware(req: NextRequest, ev: NextFetchEvent) {
  const path = req.nextUrl.pathname;
  return CLERK_PATHS.some((p) => path === p || path.startsWith(`${p}/`)) ? withClerk(req, ev) : guard(req);
}

// Static assets and the browser-tab icons never need a session.
export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.png|apple-icon.png).*)"] };
