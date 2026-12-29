import Link from "next/link";
import { getWorkspaceContext } from "@/lib/workspace";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { BrandLogo } from "@/components/brand/logo";
import { ago } from "@/lib/format";
import { syncNow } from "./connection-actions";
import { allegroEnv } from "@/lib/allegro";
import { tiktokEnv } from "@/lib/tiktok";
import { createAdminClient } from "@/lib/supabase/admin";

export default async function Connections({ searchParams }: { searchParams: Promise<{ error?: string; notice?: string }> }) {
  const { error, notice } = await searchParams;
  const { supabase, current } = await getWorkspaceContext();
  const [{ data: conns }, { data: accts }, { data: props }, { data: mAccts }, { data: sSites }, { data: camps }] = current
    ? await Promise.all([
        supabase.from("connection").select("platform,last_sync_at,status,last_error,token_expires_at,external_user_id").eq("workspace_id", current.id),
        supabase.from("ad_account").select("platform,name").eq("workspace_id", current.id).order("name"),
        supabase.from("analytics_property").select("name").eq("workspace_id", current.id).order("name"),
        supabase.from("merchant_account").select("name").eq("workspace_id", current.id).order("name"),
        supabase.from("search_site").select("name").eq("workspace_id", current.id).order("name"),
        supabase.from("campaign").select("platform").eq("workspace_id", current.id).limit(5000),
      ])
    : [{ data: [] }, { data: [] }, { data: [] }, { data: [] }, { data: [] }, { data: [] }];
  const conn = (p: string) => conns?.find((c) => c.platform === p);
  const names = (p: string) => (accts ?? []).filter((a) => a.platform === p).map((a) => a.name as string);
  const metaReady = !!(process.env.META_APP_ID && process.env.META_CONFIG_ID && process.env.META_APP_SECRET && process.env.SUPABASE_SERVICE_ROLE_KEY);
  const tiktokReady = tiktokEnv().ready;
  const woo = conn("woocommerce");
  const allegro = conn("allegro");
  const ga4 = conn("ga4");
  const merchant = conn("merchant");
  const searchc = conn("searchconsole");
  // How many accounts were picked on each connection that needs a pick. Zero means connected but empty.
  const chosen: Record<string, number> = {
    meta: names("meta").length, google: names("google").length, tiktok: names("tiktok").length, ga4: (props ?? []).length, merchant: (mAccts ?? []).length, searchconsole: (sSites ?? []).length,
  };
  // An ad account can be connected and synced yet hold no campaigns. That is not a problem with the connection, but it is not "real ROAS" either.
  const campaignCount = (p: string) => (camps ?? []).filter((c) => c.platform === p).length;
  const googleReady = !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET && process.env.SUPABASE_SERVICE_ROLE_KEY);

  const adsOn = ["meta", "google", "tiktok"].filter((p) => conn(p) && (campaignCount(p) > 0));
  const adsEmpty = ["meta", "google", "tiktok"].filter((p) => conn(p) && campaignCount(p) === 0 && (chosen[p] ?? 1) > 0);
  const storesOn = ["woocommerce", "allegro", "shopify"].filter((p) => conn(p));
  const LABEL: Record<string, string> = { meta: "Meta", google: "Google", tiktok: "TikTok", woocommerce: "WooCommerce", allegro: "Allegro", ga4: "Google Analytics", merchant: "Google Merchant Center", searchconsole: "Google Search Console", shopify: "Shopify" };
  const list = (ids: string[]) => ids.map((i) => LABEL[i]).join(", ");
  const verdict = adsOn.length && storesOn.length ? { ok: true, text: `${list(adsOn)} spend is compared with orders from ${list(storesOn)}.` }
    : adsOn.length ? { ok: false, text: `${list(adsOn)} connected. Add a store to see what your ads really earn.` }
    : storesOn.length ? { ok: false, text: `${list(storesOn)} connected. Add an ad platform to see spend and real ROAS.` }
    : { ok: false, text: "Connect one ad platform and one store. That is all it takes to see real ROAS." };

  const emptyNote = adsEmpty.length ? `${list(adsEmpty)} ${adsEmpty.length === 1 ? "is" : "are"} connected but ${adsEmpty.length === 1 ? "has" : "have"} no campaigns yet, so there is no ad spend to compare.` : null;

  // One health reading per connection, shown on its own card.
  const healthOf = (id: string): Health | null => {
    const c = conn(id);
    if (!c) return null;
    if (chosen[id] === 0) return { label: "Nothing chosen", tone: "warn", todo: "Choose which account to read, then press Save and sync." };
    return health(id, c.status as string, c.last_sync_at as string | null, c.last_error as string | null);
  };
  // The browser scanner has no connection row: it is "connected" when a live token exists, and healthy when Chrome checked in lately.
  const [{ data: scanTok }, { count: scanWaiting }] = current
    ? await Promise.all([
        createAdminClient().from("scanner_token").select("last_used_at").eq("workspace_id", current.id).is("revoked_at", null).order("last_used_at", { ascending: false, nullsFirst: false }).limit(1),
        supabase.from("scan_request").select("id", { count: "exact", head: true }).eq("workspace_id", current.id).in("status", ["pending", "claimed"]),
      ])
    : [{ data: [] }, { count: 0 }];
  const scanSeen = (scanTok ?? [])[0]?.last_used_at as string | null | undefined;
  const scannerHealth: Health | null = !(scanTok ?? []).length ? null
    : !scanSeen ? { label: "Waiting for Chrome", tone: "warn", todo: "Paste the token into the extension options and press Save." }
    : Date.now() - new Date(scanSeen).getTime() < 15 * 60000
      ? { label: scanWaiting ? `Scanning, ${scanWaiting} left` : "Running", tone: "ok", todo: "" }
      : { label: "Chrome not seen", tone: "warn", todo: `Last check-in ${ago(scanSeen)}. Open Chrome with the extension switched on.` };
  const all = Object.keys(LABEL).filter((id) => conn(id));
  const healthy = all.filter((id) => healthOf(id)?.label === "Healthy").length;
  const attention = all.length - healthy;

  const actions = (id: string, c: ReturnType<typeof conn>, pick: string, ready: boolean, label: string, daysLeft: number | null = null) =>
    c ? (
      <>
        {c.status === "needs_reauth" || (daysLeft !== null && daysLeft <= 10) ? <Button asChild size="sm"><a href={`/api/connect/${id}/start`}>Reconnect</a></Button> : null}
        <form action={syncNow}><input type="hidden" name="platform" value={id} /><Button variant="ghost" size="sm">Sync now</Button></form>
        <Button asChild variant="outline" size="sm"><Link href={`/connections/${id}`}>{pick}</Link></Button>
      </>
    ) : ready ? <Button asChild size="sm"><a href={`/api/connect/${id}/start`}>Connect {label}</a></Button>
    : <Button variant="outline" size="sm" disabled title="Not configured yet">Not configured</Button>;
  const problemOf = (c: ReturnType<typeof conn>) => c?.status === "needs_reauth" ? "Login expired. Reconnect to keep syncing." : c?.status === "error" ? `Sync failed: ${c.last_error ?? "unknown error"}` : undefined;

  return (
    <>
      <div>
        <h1 className="page" style={{ margin: 0 }}>Connections</h1>
        <p className="sub">Your ad accounts show what you spent. Your stores show what really sold. acezilla only reads them; nothing is changed without your approval.</p>
      </div>
      {error && <div className="flash flash-err">{error}</div>}
      {notice && <div className="flash flash-ok">{notice}</div>}

      <div className="stat-row">
        <div className="stat"><b className="tabnum">{all.length}</b><span>Connected</span></div>
        <div className="stat"><b className="tabnum" style={{ color: "var(--pos)" }}>{healthy}</b><span>Healthy</span></div>
        <div className="stat"><b className="tabnum" style={{ color: attention ? "var(--warn)" : undefined }}>{attention}</b><span>Need a look</span></div>
        <div className="stat verdict"><b style={{ fontSize: 15, lineHeight: 1.35, fontWeight: 700, color: verdict.ok ? "var(--pos)" : "var(--ink)" }}>{verdict.ok ? "Real ROAS is on" : "Real ROAS is off"}</b><span>{verdict.text}{emptyNote ? ` ${emptyNote}` : ""}</span></div>
      </div>

      {!(ga4 && merchant && searchc && conn("google")) && googleReady && (
        <div className="panel">
          <h3>Connect several Google services at once</h3>
          <p className="muted" style={{ margin: 0, fontSize: 14 }}>One Google login for everything you tick. You still choose which account to read for each service afterwards.</p>
          <form action="/api/connect/google/suite/start" method="get" className="suite-form">
            {([["ads", "Google Ads", !conn("google")], ["ga4", "Analytics", !ga4], ["searchconsole", "Search Console", !searchc], ["merchant", "Merchant Center", !merchant]] as const).map(([id, name, missing]) => (
              <label key={id} style={{ opacity: missing ? 1 : 0.55 }}>
                <input type="checkbox" name="s" value={id} defaultChecked={missing} style={{ accentColor: "var(--accent)" }} />{name}{missing ? "" : " (connected)"}
              </label>
            ))}
            <Button size="sm">Connect with Google</Button>
          </form>
        </div>
      )}

      <Group title="Ad platforms" sub="Spend, clicks and the ROAS each platform reports. Also the first trend signal: your own ads.">
        {(["meta", "tiktok", "google"] as const).map((id) => {
          const c = conn(id);
          const ready = id === "meta" ? metaReady : id === "tiktok" ? tiktokReady : googleReady;
          const label = id === "meta" ? "Meta" : id === "tiktok" ? "TikTok" : "Google";
          const daysLeft = c?.token_expires_at ? Math.floor((new Date(c.token_expires_at as string).getTime() - Date.now()) / 86400000) : null;
          const broken = c && (c.status === "error" || c.status === "needs_reauth");
          return (
            <Connector
              key={id} logo={<BrandLogo brand={id} />} name={id === "meta" ? "Meta Ads" : id === "tiktok" ? "TikTok Ads" : "Google Ads"}
              desc={id === "meta" ? "Facebook and Instagram campaigns" : id === "tiktok" ? "Campaigns, spend and purchases from TikTok ads" : "Search, Shopping and Performance Max"}
              health={healthOf(id)} lastSync={c?.last_sync_at as string | undefined} accounts={names(id)} accountWord="ad account"
              problem={broken ? problemOf(c) : undefined}
              warning={!broken && daysLeft !== null && daysLeft <= 10 ? `Login expires in ${Math.max(daysLeft, 0)} day${daysLeft === 1 ? "" : "s"}. Reconnect to renew.` : c && !broken && (chosen[id] ?? 0) > 0 && campaignCount(id) === 0 ? "Connected, but this account has no campaigns yet, so there is no spend to compare." : undefined}
              action={actions(id, c, "Choose accounts", ready, label, daysLeft)}
            />
          );
        })}
      </Group>

      <Group title="Stores and marketplaces" sub="Real orders and revenue. This is what makes ROAS honest, because it counts sales, not clicks.">
        <Connector
          logo={<BrandLogo brand="woocommerce" />} name="WooCommerce" desc="Your WordPress store. Install our plugin, paste a code, done."
          health={healthOf("woocommerce")} lastSync={woo?.last_sync_at as string | undefined} accounts={woo?.external_user_id ? [woo.external_user_id as string] : []} accountWord="store"
          warning={woo?.last_error ? (woo.last_error as string) : undefined}
          action={<Button asChild variant={woo ? "outline" : "solid"} size="sm"><Link href="/connections/woocommerce">{woo ? ((woo.last_error as string | null)?.startsWith("Your store sells in") ? "Fix currency" : "Manage") : "Set up"}</Link></Button>}
        />
        <Connector
          logo={<BrandLogo brand="allegro" />} name="Allegro" desc="Orders, ad costs and fees from your seller account"
          health={healthOf("allegro")} lastSync={allegro?.last_sync_at as string | undefined} accounts={allegro?.external_user_id ? [allegro.external_user_id as string] : []} accountWord="seller account"
          problem={problemOf(allegro)}
          warning={allegro && allegro.status === "active" && allegro.last_error ? (allegro.last_error as string) : undefined}
          action={
            allegro ? (
              <>
                {allegro.status === "needs_reauth" ? <Button asChild size="sm"><a href="/api/connect/allegro/start">Reconnect</a></Button> : null}
                <form action={syncNow}><input type="hidden" name="platform" value="allegro" /><Button variant="ghost" size="sm">Sync now</Button></form>
                <Button asChild variant="outline" size="sm"><Link href="/connections/allegro">Details</Link></Button>
              </>
            ) : allegroEnv().ready ? <Button asChild size="sm"><a href="/api/connect/allegro/start">Connect Allegro</a></Button>
            : <Button variant="outline" size="sm" disabled>Not configured</Button>
          }
        />
        <Connector
          logo={
            <span className="logo-row">
              <BrandLogo brand="allegro" size={40} />
              {/* Amazon and AliExpress are not in the icon set, so they get plain lettermark tiles in their brand colours. */}
              <span className="logo-tile" title="Amazon" style={{ background: "#232F3E", color: "#FF9900", fontSize: 10 }}>amazon</span>
              <span className="logo-tile" title="AliExpress" style={{ background: "#E62E04", color: "#fff" }}>Ali</span>
            </span>
          } name="Scanner" desc="A Chrome extension that runs the Market research searches: Allegro, Ceneo, Amazon, AliExpress, the Meta, Google and TikTok ad libraries and Google search ads"
          health={scannerHealth} lastSync={scanSeen ?? undefined} accounts={["your Chrome"]} accountWord="browser"
          action={<Button asChild variant="outline" size="sm"><Link href="/connections/scanner">{scannerHealth ? "Choose searches" : "Set up"}</Link></Button>}
        />
        <Connector
          logo={<span className="logo-tile" title="Claude" style={{ background: "var(--accent-soft)", color: "var(--accent-ink)" }}>AI</span>} name="Claude" desc="Let Claude (claude.ai, the apps, Claude Code) read all acezilla data and dig through it with you"
          health={null} action={<Button asChild variant="outline" size="sm"><Link href="/connections/claude">Set up</Link></Button>}
        />
        <Connector logo={<BrandLogo brand="shopify" />} name="Shopify" desc="Orders and customers for real ROAS" health={null} action={<Button variant="outline" size="sm" disabled>Coming soon</Button>} />
      </Group>

      <Group title="Google data" sub="Website visits, search words and Shopping approval. Optional, and they feed the trend radar later.">
        <Connector
          logo={<BrandLogo brand="ga4" />} name="Google Analytics 4" desc="Sessions and on-site conversions"
          health={healthOf("ga4")} lastSync={ga4?.last_sync_at as string | undefined} accounts={(props ?? []).map((p) => p.name as string)} accountWord="property"
          problem={problemOf(ga4)} action={actions("ga4", ga4, "Choose properties", googleReady, "Google Analytics")}
        />
        <Connector
          logo={<BrandLogo brand="searchconsole" />} name="Google Search Console" desc="The words people searched before reaching your website"
          health={healthOf("searchconsole")} lastSync={searchc?.last_sync_at as string | undefined} accounts={(sSites ?? []).map((a) => a.name as string)} accountWord="website"
          problem={problemOf(searchc)} action={actions("searchconsole", searchc, "Choose websites", googleReady, "Search Console")}
        />
        <Connector
          logo={<BrandLogo brand="merchant" />} name="Google Merchant Center" desc="Product approval status and Shopping traffic"
          health={healthOf("merchant")} lastSync={merchant?.last_sync_at as string | undefined} accounts={(mAccts ?? []).map((a) => a.name as string)} accountWord="account"
          problem={problemOf(merchant)} action={actions("merchant", merchant, "Choose accounts", googleReady, "Merchant Center")}
        />
      </Group>

      <div className="note-bar"><b>Suggest-only.</b> acezilla reads your data. Nothing changes in a live campaign until a person approves it.</div>
    </>
  );
}

/** How fresh and healthy a connection is. Ad platforms sync daily; WooCommerce pushes when the store changes, so quiet is normal for longer. */
type Tone = "ok" | "warn" | "bad";
interface Health { label: string; tone: Tone; todo: string }
function health(platform: string, status: string, lastSync: string | null, lastError: string | null): Health {
  const OK = "ok" as const, WARN = "warn" as const, BAD = "bad" as const;
  if (status === "needs_reauth") return { label: "Login expired", tone: BAD, todo: "Reconnect so syncing can continue." };
  if (status === "error") return { label: "Sync failing", tone: BAD, todo: lastError ? `${lastError}` : "Try Sync now. If it keeps failing, reconnect." };
  if (lastError) return { label: "Needs a look", tone: WARN, todo: lastError };
  if (!lastSync) return { label: "Waiting for data", tone: WARN, todo: platform === "woocommerce" ? "Open the acezilla plugin in WordPress and check that it is paired." : "Press Sync now." };
  const hours = (Date.now() - new Date(lastSync).getTime()) / 3600000;
  const limit = platform === "woocommerce" ? 24 * 7 : 36;
  if (hours > limit) return { label: "Stale", tone: WARN, todo: platform === "woocommerce" ? "No orders received for a week. Normal for a quiet store; otherwise check the plugin." : "Data is more than a day and a half old. Press Sync now." };
  return { label: "Healthy", tone: OK, todo: "Nothing to do." };
}

function Group({ title, sub, children }: { title: string; sub: string; children: React.ReactNode }) {
  return (
    <section className="cx-group">
      <div><h2>{title}</h2><p>{sub}</p></div>
      <div className="cx-grid">{children}</div>
    </section>
  );
}

function Connector({ logo, name, desc, health, lastSync, accounts = [], accountWord = "account", action, problem, warning }: {
  logo: React.ReactNode; name: string; desc: string; health: Health | null; lastSync?: string; accounts?: string[]; accountWord?: string; action: React.ReactNode; problem?: string; warning?: string;
}) {
  const connected = !!health;
  const tone = connected ? health.tone : "off";
  const detail = connected
    ? accounts.length > 0
      ? `${accounts.length} ${accounts.length === 1 ? accountWord : accountWord.replace(/y$/, "ie") + "s"}: ${accounts.join(", ")}`
      : lastSync ? "" : "No accounts selected yet."
    : desc;
  return (
    <div className={`cx cx-${tone}`}>
      <div className="cx-top">
        <span className="cx-logo">{logo}</span>
        <div className="cx-title">
          <b>{name}</b>
          <span className={`cx-chip cx-chip-${tone}`}>{connected ? health.label : "Not connected"}</span>
        </div>
      </div>
      <p className="cx-desc">{detail}{connected && lastSync ? `${detail ? " · " : ""}synced ${ago(lastSync)}` : ""}</p>
      {problem && <p className="cx-msg cx-bad">{problem}</p>}
      {!problem && connected && health.tone !== "ok" && <p className="cx-msg cx-warn">{health.todo}</p>}
      {warning && <p className="cx-msg cx-warn">{warning}</p>}
      <div className="cx-actions">{action}</div>
    </div>
  );
}
