import { ScrollTo } from "@/components/app/scroll-to";
import Link from "next/link";
import { AD_SOURCE_NAME, adBreakdown, adRef, type AdAdvice, type AdFacts, type LandingFacts } from "@acezilla/models";
import { Step, StepFlow } from "@/components/app/step-flow";
import { LiveFilter } from "@/components/app/live-filter";
import { PendingSubmit } from "@/components/app/pending-submit";
import { CopyButton } from "@/components/seo/copy-button";
import { bingAdFacts, loadMyListings, loadPickables, loadRead, queueRead, readState, type ReadState } from "@/lib/copy";
import { createAdminClient } from "@/lib/supabase/admin";
import { getWorkspaceContext } from "@/lib/workspace";
import { int } from "@/lib/format";
import { adviseAd, readAd, readLanding } from "../actions";
import { ReadStatus } from "../read-status";
import { CopyTabs } from "@/components/app/view-switch";
import { MinePicker } from "../mine-picker";

export const metadata = { title: "Copy an ad strategy · acezilla" };
export const dynamic = "force-dynamic";

type SP = { ad?: string; mine?: string; kw?: string; q?: string; p?: string; brief?: string; error?: string; go?: string };
const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

function Hidden({ sp, skip = [] }: { sp: SP; skip?: (keyof SP)[] }) {
  return <>{(["ad", "mine", "kw"] as const).filter((k) => !skip.includes(k) && sp[k]).map((k) => <input key={k} type="hidden" name={k} value={sp[k]} />)}</>;
}

function Facts({ items }: { items: [string, React.ReactNode][] }) {
  const shown = items.filter(([, v]) => v !== null && v !== undefined && v !== "" && !(Array.isArray(v) && !v.length));
  return <dl className="cp-facts">{shown.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>;
}

function LandingView({ l }: { l: LandingFacts }) {
  const join = (a: string[]) => (a.length ? a.join(" · ") : null);
  return (
    <div className="card">
      <span className="eyebrow">{l.host}</span>
      <h3>{l.url ? <a href={l.url} target="_blank" rel="noopener noreferrer nofollow">{l.headline ?? l.title}</a> : l.headline ?? l.title}</h3>
      <Facts items={[["Prices", join(l.prices)], ["Discount", join(l.discounts)], ["Delivery", join(l.delivery)], ["Bundles", join(l.bundles)], ["Guarantee and returns", join(l.guarantee)], ["Urgency", join(l.urgency)], ["Reviews shown", join(l.reviews)], ["Payment", join(l.payments)]]} />
      {l.subheads.length > 0 && <details><summary>{l.subheads.length} section headings on the page</summary><ul className="cp-bullets">{l.subheads.map((s, i) => <li key={i}>{s}</li>)}</ul></details>}
    </div>
  );
}

function Advice({ a }: { a: AdAdvice }) {
  return (
    <section className="card">
      <div className="cp-advice-block"><h4>Their strategy</h4><p>{a.strategy}</p></div>
      <div className="cp-advice-block"><div className="az-card-head"><h4>Ad texts for your product</h4></div><ul className="cp-titles">{a.primaryTexts.map((t) => <li key={t}><span>{t}</span><small className="muted tabnum">{t.length}</small><CopyButton text={t} /></li>)}</ul></div>
      <div className="cp-advice-block"><div className="az-card-head"><h4>Headlines</h4></div><ul className="cp-titles">{a.headlines.map((t) => <li key={t}><span>{t}</span><small className="muted tabnum">{t.length}/40</small><CopyButton text={t} /></li>)}</ul></div>
      <Facts items={[["Button", a.cta], ["Who to target", a.audience]]} />
      {a.landingPage.length > 0 && <div className="cp-advice-block"><div className="az-card-head"><h4>Your product page must show</h4><CopyButton text={a.landingPage.join("\n")} label="Copy all" /></div><ul>{a.landingPage.map((t, i) => <li key={i}>{t}</li>)}</ul></div>}
      <p className="muted">Suggestions only: acezilla never creates or changes ads on Meta, TikTok or Bing. Paste these into the ad platform yourself.</p>
    </section>
  );
}

export default async function CopyAd({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const { supabase, current } = await getWorkspaceContext();
  if (!current) return null;
  const admin = createAdminClient();
  const shopWs = current.market_of ?? current.id;
  const ref = sp.ad ? adRef(sp.ad) : null;
  const { ads } = await loadPickables(supabase, current.id);
  const picked = ref ? ads.find((a) => a.source === ref.source && a.id === ref.id) ?? null : null;
  const kw = sp.kw || picked?.keyword || null;
  const key = ref ? `${ref.source}:${ref.id}` : "";

  // The ad: Meta and TikTok are read by the scanner; Bing is already complete from Microsoft's library.
  let ad = ref ? await loadRead<AdFacts>(supabase, current.id, ref.source, ref.id) : null;
  let adState: ReadState = { state: "none" };
  if (ref?.source === "bing_ad" && !ad && picked) {
    const facts = bingAdFacts(picked);
    if (facts) {
      const at = new Date().toISOString();
      await admin.from("listing_read").upsert({ workspace_id: current.id, source: "bing_ad", external_id: ref.id, url: ref.url, data: facts, read_at: at }, { onConflict: "workspace_id,source,external_id" });
      if (facts.landing) await queueRead(admin, current.id, "landing", key, facts.landing);
      ad = { data: facts, url: ref.url, at };
    }
  }
  if (ref && ref.source !== "bing_ad") {
    adState = await readState(supabase, current.id, "ad_detail", key, ad?.at ?? null);
    if (adState.state === "none") { await queueRead(admin, current.id, "ad_detail", key, ref.url); adState = { state: "waiting", since: new Date().toISOString() }; }
  } else if (ad) adState = { state: "ready", at: ad.at };

  const landing = ref ? await loadRead<LandingFacts>(supabase, current.id, "landing", key) : null;
  const landingState = ref && ad?.data.landing ? await readState(supabase, current.id, "landing", key, landing?.at ?? null) : { state: "none" as const };
  const b = ad ? adBreakdown(ad.data, landing?.data ?? null) : null;

  const mineList = await loadMyListings(supabase, shopWs);
  const briefQ = supabase.from("copy_brief").select("id,ai,created_at").eq("workspace_id", current.id).eq("kind", "ad");
  const { data: briefRows } = ref && sp.mine ? await (sp.brief ? briefQ.eq("id", sp.brief) : briefQ.contains("subject", { theirs: key, mine: sp.mine })).order("created_at", { ascending: false }).limit(1) : { data: null };
  const brief = briefRows?.[0] ? { ai: briefRows[0].ai as AdAdvice, at: briefRows[0].created_at as string } : null;

  const choices = [...ads].sort((x, y) => (y.days ?? -1) - (x.days ?? -1)).slice(0, 1000);
  const mineHref = (v: string) => `/copy/ad?${new URLSearchParams({ ...(sp.ad ? { ad: sp.ad } : {}), ...(sp.kw ? { kw: sp.kw } : {}), mine: v })}`;

  return (
    <>
      <header className="az-pagehead">
        <div>
          <h1 className="page">Copy an ad strategy</h1>
          <p className="sub">Pick one competitor ad. acezilla reads that ad in full (texts, button, run time and, in the EU, who it reached) and the page it sends people to, then writes your version for one of your products.</p>
        </div>
      </header>
      <CopyTabs on="ad" />
      {sp.error && <p className="card cp-error">{sp.error}</p>}

      <StepFlow id="copy-ad">
        <Step label="1 · The ad" hint="An ad from your scans (longest running first: those usually pay for themselves), or paste a Meta, TikTok or Bing ad library address.">
          {ref ? (
            <div className="card cp-picked">
              <div><span className="tag">{AD_SOURCE_NAME[ref.source]}</span> <b>{ad?.data.advertiser ?? picked?.advertiser ?? "Ad"}</b>{kw && <span className="muted"> · found for “{kw}”</span>} · <a className="link" href={ref.url} target="_blank" rel="noopener noreferrer nofollow">Open in the library ↗</a></div>
              <ReadStatus state={adState} what="the ad">
                {ref.source !== "bing_ad" && (adState.state === "ready" || adState.state === "failed") && <form action={readAd}><Hidden sp={sp} /><button className="btn btn-sm btn-ghost" type="submit">Read again</button></form>}
              </ReadStatus>
              <Link className="link" href="/copy/ad">Pick another</Link>
            </div>
          ) : (
            <>
              <form action={readAd} className="card bs-filter">
                <div className="az-card-head"><h3>Paste an address</h3><small className="muted">Meta, TikTok or Bing ad library address</small></div>
                <div className="az-search-row">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.07 0l3-3a5 5 0 0 0-7.07-7.07l-1.5 1.5M14 11a5 5 0 0 0-7.07 0l-3 3a5 5 0 0 0 7.07 7.07l1.5-1.5" /></svg>
                  <input name="ad" placeholder="https://www.facebook.com/ads/library/?id=… or a TikTok / Bing ad library address" aria-label="Ad address" maxLength={600} />
                  <button className="btn" type="submit">Use this ad</button>
                </div>
              </form>
              <div className="card cp-pick">
                <div className="az-card-head"><h3>Or pick an ad from your scans</h3>{choices.length > 0 && <small className="muted tabnum">{choices.length} found</small>}</div>
                {choices.length > 0 && <LiveFilter scope="cp-ad-list" placeholder="Filter by advertiser, text or keyword" choices={[{ attr: "kw", label: "All keywords", values: [...new Set(choices.map((c) => c.keyword))].sort().map((v) => ({ value: v, label: v })) }, { attr: "src", label: "All platforms", values: [...new Set(choices.map((c) => c.source))].map((v) => ({ value: v, label: AD_SOURCE_NAME[v] })) }]} />}
              {!choices.length ? <p className="muted">No ads in your scans yet. Search a keyword in <Link className="link" href="/trends/explore">Market research</Link> first.</p> : (
                <table className="t cp-picklist" id="cp-ad-list">
                  <thead><tr><th style={{ textAlign: "left" }}>Advertiser and ad</th><th>Platform</th><th className="num">Days running</th><th /></tr></thead>
                  <tbody>{choices.map((a) => (
                    <tr key={`${a.source}:${a.id}`} data-search={`${a.advertiser} ${a.text ?? ""} ${a.keyword}`} data-src={a.source} data-kw={a.keyword}>
                      <td style={{ textAlign: "left" }}><b>{a.advertiser}</b>{a.text ? <><br /><small className="muted">{a.text.slice(0, 140)}{a.text.length > 140 ? "…" : ""}</small></> : null}<br /><small className="muted">{a.keyword}</small></td>
                      <td><span className="tag">{AD_SOURCE_NAME[a.source]}</span></td>
                      <td className="num tabnum">{a.days === null ? "—" : int(a.days)}</td>
                      <td className="num"><Link className="btn btn-sm" href={`/copy/ad?ad=${encodeURIComponent(a.url)}&kw=${encodeURIComponent(a.keyword)}`}>Copy</Link></td>
                    </tr>
                  ))}</tbody>
                </table>
              )}
              </div>
            </>
          )}
        </Step>

        <Step label="2 · What the ad does" hint="Read from the ad itself. How long it runs is a hint, not proof: spend and sales are never visible.">
          {!ad || !b ? <p className="muted">{ref ? "Waiting for the ad to be read." : "Pick an ad first."}</p> : (
            <div className="cp-side">
              <div className="card">
                <span className="eyebrow">The ad</span>
                {ad.data.texts.map((t, i) => <p key={i} className="cp-adtext">{t}</p>)}
                {ad.data.headline && <p><b>{ad.data.headline}</b></p>}
                {ad.data.texts.length > 1 && <p className="muted tabnum">{ad.data.texts.length} text versions</p>}
              </div>
              <div className="card">
                <span className="eyebrow">Breakdown</span>
                <Facts items={[
                  ["Hook (first line)", b.hook], ["Angle", b.angleLabel], ["Offer", b.offers.length ? b.offers.join(", ") : "no clear offer"], ["Button", b.cta], ["Format", b.format],
                  ["Run time", b.signal], ["Who it reached", b.audience], ["Where it runs", ad.data.platforms.join(", ")],
                  ["Versions", ad.data.versions ? <span className="tabnum">{int(ad.data.versions)} ads use this creative</span> : null],
                ]} />
                {ad.data.ages.length > 0 && <div className="cp-ages">{ad.data.ages.map((a) => <span key={a.band} className="tag tabnum">{a.band}: {a.value}</span>)}</div>}
              </div>
            </div>
          )}
        </Step>

        <Step label="3 · Where it sends people" hint="The page behind the ad: the real offer.">
          {!ad ? <p className="muted">Comes after the ad is read.</p> : !ad.data.landing ? <p className="muted">The ad shows no link to a shop page (it may send people to a message or a form).</p> : (
            <>
              <div className="cp-picked card">
                <span className="muted">{ad.data.landing}</span>
                <ReadStatus state={landingState} what="the landing page">
                  {(landingState.state === "failed" || landingState.state === "ready") && <form action={readLanding}><Hidden sp={sp} /><button className="btn btn-sm btn-ghost" type="submit">Read again</button></form>}
                </ReadStatus>
                {landingState.state === "failed" && /Allow landing pages/.test(landingState.error) && <small className="muted">Open the acezilla scanner in Chrome (puzzle icon › acezilla), press <b>Allow landing pages</b> once, then Read again.</small>}
              </div>
              {landing && <LandingView l={landing.data} />}
              {b && b.landingMatch.length > 0 && <ul className="cp-bullets">{b.landingMatch.map((t, i) => <li key={i}>{t}</li>)}</ul>}
            </>
          )}
        </Step>

        <Step label="4 · Your version" hint="Pick the product to advertise; the AI writes texts, headlines, the button and who to target, using the same strategy.">
          {!ad ? <p className="muted">Available once the ad is read.</p> : !mineList.length ? <p className="muted">No Allegro offers or shop products yet. Connect them under <Link className="link" href="/connections">Connections</Link>.</p> : (
            <>
              <MinePicker list={mineList} chosen={sp.mine} href={mineHref} verb="Choose" />
              {sp.mine && <form action={adviseAd}><Hidden sp={{ ...sp, kw: kw ?? undefined }} /><PendingSubmit label={brief ? "Write a new version" : "Write my version"} pending="Writing your version…" />{brief && <small className="muted"> · last written {when(brief.at)}</small>}</form>}
              {brief && <div id="cp-suggestions" className="cp-anchor"><Advice a={brief.ai} />{sp.go === "cp-suggestions" && <ScrollTo id="cp-suggestions" />}</div>}
            </>
          )}
        </Step>
      </StepFlow>
    </>
  );
}
