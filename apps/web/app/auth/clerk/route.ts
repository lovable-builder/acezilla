import { NextResponse } from "next/server";
import { currentUser } from "@clerk/nextjs/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

/**
 * Clerk is the sign-in front door; the app's data layer still runs on Supabase sessions (row-level security).
 * After Clerk signs someone in, this turns that into a Supabase session for the account with the same VERIFIED e-mail
 * (creating it the first time), then sends them to the app. An unverified e-mail never gets a session.
 */
export async function GET(req: Request) {
  const origin = new URL(req.url).origin;
  const fail = (m: string) => NextResponse.redirect(`${origin}/login?error=${encodeURIComponent(m)}`);

  const user = await currentUser();
  if (!user) return fail("Sign in first.");
  const primary = user.emailAddresses.find((e) => e.id === user.primaryEmailAddressId);
  if (!primary || primary.verification?.status !== "verified") return fail("Your e-mail address is not verified yet.");
  const email = primary.emailAddress.toLowerCase();

  // A one-time link for that address, redeemed right here on the server so no link is ever sent or shown.
  const { data, error } = await createAdminClient().auth.admin.generateLink({ type: "magiclink", email });
  const hash = data?.properties?.hashed_token;
  if (error || !hash) {
    console.warn(`[auth/clerk] generateLink failed: ${error?.message ?? "no token"}`);
    return fail("Could not finish signing in. Please try again.");
  }
  const supabase = await createClient();
  const { error: verr } = await supabase.auth.verifyOtp({ type: "magiclink", token_hash: hash });
  if (verr) {
    console.warn(`[auth/clerk] verifyOtp failed: ${verr.message}`);
    return fail("Could not finish signing in. Please try again.");
  }
  const next = new URL(req.url).searchParams.get("next");
  return NextResponse.redirect(`${origin}${next && next.startsWith("/") && !next.startsWith("//") ? next : "/dashboard"}`);
}
