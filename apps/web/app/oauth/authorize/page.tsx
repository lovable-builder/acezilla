import { redirect } from "next/navigation";
import { BrandMark } from "@/components/brand/brand-mark";
import { createClient } from "@/lib/supabase/server";
import { getClient, issueCode } from "@/lib/mcp/oauth";

export const metadata = { title: "Allow Claude · acezilla" };
export const dynamic = "force-dynamic";

type Q = { client_id?: string; redirect_uri?: string; response_type?: string; code_challenge?: string; code_challenge_method?: string; state?: string; scope?: string; resource?: string };

/** Where Claude sends you to let it read acezilla. The middleware makes you sign in first and brings you back here. */
export default async function Authorize({ searchParams }: { searchParams: Promise<Q> }) {
  const q = await searchParams;
  const client = q.client_id ? await getClient(q.client_id) : null;
  const problem = !client ? "This app is not registered. Remove the connector in Claude and add it again."
    : !q.redirect_uri || !client.redirect_uris.includes(q.redirect_uri) ? "The return address does not match the registered app."
    : q.response_type !== "code" ? "Unsupported sign-in type."
    : !q.code_challenge || q.code_challenge_method !== "S256" ? "The request is missing its PKCE check." : null;
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  const email = auth.user?.email ?? "your account";

  async function decide(form: FormData) {
    "use server";
    const sb = await createClient();
    const { data } = await sb.auth.getUser();
    const c = q.client_id ? await getClient(q.client_id) : null;
    if (!data.user || !c || !q.redirect_uri || !c.redirect_uris.includes(q.redirect_uri) || !q.code_challenge) redirect("/dashboard");
    const back = new URL(q.redirect_uri);
    if (q.state) back.searchParams.set("state", q.state);
    if (form.get("allow") === "yes") back.searchParams.set("code", await issueCode(c.client_id, data.user.id, q.redirect_uri, q.code_challenge));
    else back.searchParams.set("error", "access_denied");
    redirect(back.toString());
  }

  return (
    <div className="auth-wrap">
      <form className="card auth-card" action={decide}>
        <div className="logo"><BrandMark size={34} /><span className="logo-word">acezilla</span></div>
        {problem ? (
          <><h1 className="page" style={{ fontSize: 24 }}>Can&apos;t connect</h1><p className="sub" role="alert" style={{ color: "var(--neg)" }}>{problem}</p></>
        ) : (
          <>
            <h1 className="page" style={{ fontSize: 24 }}>Allow {client!.name} to use acezilla?</h1>
            <p className="sub">Signed in as <b>{email}</b>. {client!.name} will be able to:</p>
            <ul className="muted" style={{ margin: 0, paddingLeft: 18, fontSize: 14, display: "flex", flexDirection: "column", gap: 4 }}>
              <li>read everything in your workspaces: Market research, Best sellers, Trend radar, Coming from abroad, competitors, SEO, sales and ad spend</li>
              <li>start acezilla&apos;s own reads (a keyword research, a scan, Read now) for owners, admins and buyers</li>
              <li>never change anything on Meta, Google, TikTok, Allegro or your shop</li>
            </ul>
            <p className="muted" style={{ fontSize: 12, margin: 0 }}>You can stop it any time in Setup › Connections › Claude.</p>
            <button className="btn" name="allow" value="yes">Allow</button>
            <button className="btn" name="allow" value="no" style={{ background: "var(--surface)", color: "var(--ink)", border: "1px solid var(--line2)" }}>Deny</button>
          </>
        )}
      </form>
    </div>
  );
}
