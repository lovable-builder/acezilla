import Link from "next/link";
import { Card } from "@/components/ui/card";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { ago, int } from "@/lib/format";
import { ClaudeKeyMaker, RevokeClaude } from "@/components/connections/claude-keys";

export const metadata = { title: "Claude · acezilla" };
export const dynamic = "force-dynamic";

/** Connect Claude (claude.ai, the apps, Claude Code) to acezilla's MCP server. */
export default async function ClaudePage() {
  const { data: auth } = await (await createClient()).auth.getUser();
  if (!auth.user) return <Card>Sign in first.</Card>;
  const admin = createAdminClient();
  const [{ data: tokens }, { count: calls }] = await Promise.all([
    admin.from("mcp_token").select("id,label,kind,created_at,last_used_at,expires_at").eq("user_id", auth.user.id).is("revoked_at", null).order("created_at", { ascending: false }).limit(100),
    admin.from("mcp_call").select("id", { count: "exact", head: true }).eq("user_id", auth.user.id).gte("at", new Date(Date.now() - 7 * 86400000).toISOString()),
  ]);
  const site = (process.env.NEXT_PUBLIC_SITE_URL ?? process.env.NEXT_PUBLIC_APP_URL ?? "https://acezilla.pl").replace(/\/$/, "");
  const url = `${site}/api/mcp`;
  // A Claude sign-in renews itself every hour (the old token is stopped), so each live row is one key or one signed-in app.
  const rows = (tokens ?? []).filter((t) => t.kind === "key" || Date.parse(String(t.created_at)) > Date.now() - 60 * 86400000);
  return (
    <>
      <header className="az-pagehead">
        <div>
          <div className="eyebrow"><Link href="/connections" className="link">Setup</Link> · Claude</div>
          <h1 className="page">Claude</h1>
          <p className="sub">Let Claude read everything in acezilla and dig through it with you: which products are coming, what sellers gain, what competitors run, what your ads really earn. Claude can also start acezilla&apos;s own reads. It never changes anything on an ad platform, Allegro or your shop.</p>
        </div>
      </header>
      <div className="stat-row">
        <div className="stat"><b className="tabnum">{int(rows.length)}</b><span>Keys and Claude sign-ins</span></div>
        <div className="stat"><b className="tabnum">{int(calls ?? 0)}</b><span>Questions Claude asked in 7 days</span></div>
      </div>
      <div className="panel">
        <h3>claude.ai, Claude desktop and the phone app</h3>
        <ol className="muted" style={{ margin: 0, paddingLeft: 18, fontSize: 14, display: "flex", flexDirection: "column", gap: 4 }}>
          <li>In claude.ai open <b>Settings › Connectors</b> and press <b>Add custom connector</b>.</li>
          <li>Name it <b>acezilla</b> and paste this address: <code className="tabnum">{url}</code></li>
          <li>Press <b>Connect</b>. acezilla asks you to sign in and press <b>Allow</b>. The connector then works in the desktop and phone apps too.</li>
        </ol>
      </div>
      <div className="panel">
        <h3>Claude Code</h3>
        <p className="muted" style={{ margin: 0 }}>Make a key, then run the line it shows in a terminal. Or skip the key: run <code>claude mcp add --transport http --scope user acezilla {url}</code> and sign in when Claude Code asks.</p>
        <ClaudeKeyMaker url={url} />
      </div>
      <div className="panel">
        <h3>Who can use your acezilla <span className="muted tabnum">({rows.length})</span></h3>
        {rows.length === 0 ? <span className="muted">No keys or sign-ins yet.</span> : rows.map((t) => (
          <div key={t.id as string} className="rowline">
            <span><b>{t.label as string}</b> <span className="tag">{t.kind === "key" ? "Key" : "Signed in"}</span> <span className="muted">· made {ago(t.created_at as string)}{t.last_used_at ? ` · used ${ago(t.last_used_at as string)}` : " · not used yet"}</span></span>
            <RevokeClaude id={t.id as string} />
          </div>
        ))}
      </div>
    </>
  );
}
