import { NextResponse } from "next/server";
import { auth, clerkClient } from "@clerk/nextjs/server";
import { createClient } from "@/lib/supabase/server";

export async function POST(req: Request) {
  const supabase = await createClient();
  await supabase.auth.signOut();
  // End the Clerk session too, or the sign-in page would sign the person straight back in.
  try {
    const { sessionId } = await auth();
    if (sessionId) await (await clerkClient()).sessions.revokeSession(sessionId);
  } catch (e) {
    console.warn(`[auth/signout] clerk session not revoked: ${e instanceof Error ? e.message : e}`);
  }
  return NextResponse.redirect(new URL("/login", req.url), { status: 303 });
}
