import { ScrollTo } from "@/components/app/scroll-to";
import Link from "next/link";
import { LISTING_SOURCE_NAME, compareListings, listingRef, readListingFacts, uniquePhotos, type ListingAdvice, type ListingAnalysis, type ListingComparison, type ListingFacts, type ListingReading } from "@acezilla/models";
import { Step, StepFlow } from "@/components/app/step-flow";
import { LiveFilter } from "@/components/app/live-filter";
import { PendingSubmit } from "@/components/app/pending-submit";
import { CopyButton } from "@/components/seo/copy-button";
import { loadMyListings, loadPickables, loadRead, queueRead, rankByTitle, readMyListing, readState, searchWords, type ReadState } from "@/lib/copy";
import { createAdminClient } from "@/lib/supabase/admin";
import { getWorkspaceContext } from "@/lib/workspace";
import { int } from "@/lib/format";
import { adviseListing, analyseListing, readListing } from "../actions";
import { ReadStatus } from "../read-status";
import { CopyTabs } from "@/components/app/view-switch";
import { MinePicker } from "../mine-picker";

export const metadata = { title: "Copy a best seller · acezilla" };
export const dynamic = "force-dynamic";

type SP = { offer?: string; mine?: string; kw?: string; q?: string; brief?: string; read?: string; error?: string; go?: string };
const money = (v: number | null, c: string | null) => (v === null ? "—" : `${v.toLocaleString("pl-PL", { minimumFractionDigits: v % 1 ? 2 : 0, maximumFractionDigits: 2 })} ${c ?? "zł"}`);

function Hidden({ sp, skip = [] }: { sp: SP; skip?: (keyof SP)[] }) {
  return <>{(["offer", "mine", "kw"] as const).filter((k) => !skip.includes(k) && sp[k]).map((k) => <input key={k} type="hidden" name={k} value={sp[k]} />)}</>;
}

function ListingCard({ l, who }: { l: ListingFacts; who: string }) {
  return (
    <div className="card cp-listing">
      <span className="eyebrow">{who}</span>
      <h3>{l.url ? <a href={l.url} target="_blank" rel="noopener noreferrer nofollow">{l.title}</a> : l.title}</h3>
      <p className="tabnum"><b>{money(l.price, l.currency)}</b>{l.delivery ? <span className="muted"> · {l.delivery}</span> : null}{l.reviews ? <span className="muted"> · {int(l.reviews)} reviews{l.rating ? ` · ${l.rating}/5` : ""}</span> : null}{l.sold ? <span className="muted"> · {int(l.sold)} sold</span> : null}</p>
      {l.images.length > 0 && <div className="cp-thumbs">{l.images.slice(0, 8).map((src) => <img key={src} src={src} alt="" loading="lazy" referrerPolicy="no-referrer" />)}{l.images.length > 8 && <span className="muted tabnum">+{l.images.length - 8}</span>}</div>}
      {(l.badges ?? []).length > 0 && <p>{(l.badges ?? []).map((b) => <span key={b} className="tag" style={{ marginRight: 6 }}>{b}</span>)}</p>}
      {l.bullets.length > 0 && <ul className="cp-bullets">{l.bullets.slice(0, 8).map((b, i) => <li key={i}>{b}</li>)}</ul>}
      {l.params.length > 0 && (
        <details><summary>{l.params.length} parameters</summary><table className="t cp-params"><tbody>{l.params.map((p) => <tr key={p.name}><td>{p.name}</td><td>{p.value}</td></tr>)}</tbody></table></details>
      )}
      {l.description && <details><summary>Description · <span className="tabnum">{int(l.description.length)}</span> characters</summary><p className="cp-desc">{l.description}</p></details>}
    </div>
  );
}

/** Their page on its own, counted: same table style as the comparison below. */
function Counted({ r }: { r: ListingReading }) {
  return (
    <section className="card">
      <div className="az-card-head"><h3>What their page has</h3><span className="muted">counted from the page: nothing here is guessed</span></div>
      <table className="t cp-cmp">
        <thead><tr><th style={{ textAlign: "left" }}>What</th><th>Their listing</th><th style={{ textAlign: "left" }}>What it means</th></tr></thead>
        <tbody>{r.rows.map((x) => <tr key={x.id}><td style={{ textAlign: "left" }}>{x.label}</td><td className="num tabnum">{x.value}</td><td style={{ textAlign: "left" }} className="muted">{x.note ?? ""}</td></tr>)}</tbody>
      </table>
      {r.wordsIn.length > 0 && <p className="cp-chips"><b>Search words in their title:</b> {r.wordsIn.map((w) => <span key={w} className="tag">{w}</span>)}</p>}
      {r.wordsOut.length > 0 && <p className="cp-chips"><b>Searched, but missing from their title:</b> {r.wordsOut.map((w) => <span key={w} className="tag">{w}</span>)}</p>}
    </section>
  );
}

function Analysis({ a }: { a: ListingAnalysis }) {
  const block = (title: string, items: string[]) => items.length > 0 && <div className="cp-advice-block"><div className="az-card-head"><h4>{title}</h4></div><ul>{items.map((t, i) => <li key={i}>{t}</li>)}</ul></div>;
  return (
    <section className="card">
      {block("Why it sells", a.whyItSells)}
      {block("Where you could beat it", a.weakSpots)}
      {a.buyerAngle && <div className="cp-advice-block"><h4>Who buys it</h4><p>{a.buyerAngle}</p></div>}
      {a.keyWords.length > 0 && <div className="cp-advice-block"><div className="az-card-head"><h4>Search words it ranks on</h4><CopyButton text={a.keyWords.join(", ")} label="Copy all" /></div><p className="cp-chips">{a.keyWords.map((w) => <span key={w} className="tag">{w}</span>)}</p></div>}
    </section>
  );
}

function Comparison({ cmp }: { cmp: ListingComparison }) {
  return (
    <section className="card">
      <div className="az-card-head"><h3>Point by point</h3><span className="tabnum muted">you match or beat them on {cmp.score}%</span></div>
      <table className="t cp-cmp">
        <thead><tr><th style={{ textAlign: "left" }}>What</th><th>Best seller</th><th>Yours</th><th style={{ textAlign: "left" }}>What it means</th></tr></thead>
        <tbody>{cmp.rows.map((r) => (
          <tr key={r.id}>
            <td style={{ textAlign: "left" }}>{r.label}</td>
            <td className={`num tabnum ${r.lead === "theirs" ? "cp-ahead" : ""}`}>{r.theirs}</td>
            <td className={`num tabnum ${r.lead === "yours" ? "cp-ahead" : r.lead === "theirs" ? "cp-behind" : ""}`}>{r.yours}</td>
            <td style={{ textAlign: "left" }} className="muted">{r.tip ?? (r.lead === "yours" ? "You are ahead here." : r.lead === "same" ? "About the same." : "")}</td>
          </tr>
        ))}</tbody>
      </table>
      {cmp.missingWords.length > 0 && <p className="cp-chips"><b>Search words in their title, not in yours:</b> {cmp.missingWords.map((w) => <span key={w} className="tag">{w}</span>)}</p>}
      {cmp.missingParams.length > 0 && <p className="cp-chips"><b>Parameters they fill, you don&apos;t:</b> {cmp.missingParams.map((w) => <span key={w} className="tag">{w}</span>)}</p>}
    </section>
  );
}

function Advice({ a }: { a: ListingAdvice }) {
  const block = (title: string, items: string[], copyAll = true) => items.length > 0 && (
    <div className="cp-advice-block">
      <div className="az-card-head"><h4>{title}</h4>{copyAll && <CopyButton text={items.join("\n")} label="Copy all" />}</div>
      <ul>{items.map((t, i) => <li key={i}>{t}</li>)}</ul>
    </div>
  );
  return (
    <section className="card">
      {block("Why their listing sells", a.whyTheySell, false)}
      <div className="cp-advice-block">
        <div className="az-card-head"><h4>New titles for your listing</h4></div>
        <ul className="cp-titles">{a.titles.map((t) => <li key={t}><span>{t}</span><small className="muted tabnum">{t.length}/75</small><CopyButton text={t} /></li>)}</ul>
      </div>
      {block("Description: sections and points, in order", a.descriptionOutline)}
      {block("Parameters to fill", a.paramsToFill)}
      {block("Photos to add", a.photos, false)}
      {a.priceDelivery && <div className="cp-advice-block"><h4>Price and delivery</h4><p>{a.priceDelivery}</p></div>}
      <p className="muted">Suggestions only: acezilla never changes your Allegro offer or your shop. Paste what you like there yourself.</p>
    </section>
  );
}

export default async function CopyListing({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const { supabase, current } = await getWorkspaceContext();
  if (!current) return null;
  const admin = createAdminClient();
  const shopWs = current.market_of ?? current.id;
  const ref = sp.offer ? listingRef(sp.offer) : null;
  const { listings } = await loadPickables(supabase, current.id);
  const picked = ref ? listings.find((l) => l.source === ref.source && l.id === ref.id) ?? null : null;
  const kw = sp.kw || picked?.keyword || null;

  // Their listing: stored read, or ask the scanner (once) the moment it is picked.
  const key = ref ? `${ref.source}:${ref.id}` : "";
  const theirs = ref ? await loadRead<ListingFacts>(supabase, current.id, ref.source, ref.id) : null;
  if (theirs) theirs.data.images = uniquePhotos(theirs.data.images ?? []); // reads saved before photos were de-duplicated
  let state: ReadState = ref ? await readState(supabase, current.id, "listing", key, theirs?.at ?? null) : { state: "none" };
  if (ref && state.state === "none") { await queueRead(admin, current.id, "listing", key, ref.url); state = { state: "waiting", since: new Date().toISOString() }; }

  const mineList = rankByTitle(await loadMyListings(supabase, shopWs), theirs?.data.title ?? picked?.name ?? "");
  const [channel, myId] = (sp.mine ?? "").split(":");
  let yours: ListingFacts | null = null;
  let yoursError: string | null = null;
  if (channel && myId) { try { yours = await readMyListing(admin, shopWs, channel, myId); yours.images = uniquePhotos(yours.images); } catch (e) { yoursError = e instanceof Error ? e.message : "Your listing could not be read"; } }
  const words = theirs ? await searchWords(supabase, current.id, kw) : [];
  const counted = theirs ? readListingFacts(theirs.data, words, { titleMax: ref?.source === "allegro" ? 75 : 200 }) : null;
  const readQ = supabase.from("copy_brief").select("id,ai,created_at").eq("workspace_id", current.id).eq("kind", "listing_read");
  const { data: readRows } = ref && theirs ? await (sp.read ? readQ.eq("id", sp.read) : readQ.contains("subject", { theirs: key })).order("created_at", { ascending: false }).limit(1) : { data: null };
  const analysis = readRows?.[0] ? { ai: readRows[0].ai as ListingAnalysis, at: readRows[0].created_at as string } : null;
  const cmp = theirs && yours ? compareListings(theirs.data, yours, words, { titleMax: channel === "allegro" ? 75 : 120 }) : null;

  const briefQ = supabase.from("copy_brief").select("id,ai,created_at").eq("workspace_id", current.id).eq("kind", "listing");
  const { data: briefRows } = ref && sp.mine ? await (sp.brief ? briefQ.eq("id", sp.brief) : briefQ.contains("subject", { theirs: key, mine: sp.mine })).order("created_at", { ascending: false }).limit(1) : { data: null };
  const brief = briefRows?.[0] ? { ai: briefRows[0].ai as ListingAdvice, at: briefRows[0].created_at as string } : null;

  const choices = [...listings].sort((a, b) => (b.units ?? -1) - (a.units ?? -1) || (b.reviews ?? -1) - (a.reviews ?? -1)).slice(0, 1000);
  const mineHref = (v: string) => `/copy/listing?${new URLSearchParams({ ...(sp.offer ? { offer: sp.offer } : {}), ...(sp.kw ? { kw: sp.kw } : {}), mine: v })}`;

  return (
    <>
      <header className="az-pagehead">
        <div>
          <h1 className="page">Copy a best seller</h1>
          <p className="sub">Pick one best-selling listing. acezilla reads it in full in your Chrome and shows what makes it sell. Then, if you want to go deeper, set it next to one of yours and get what to change.</p>
        </div>
      </header>
      <CopyTabs on="listing" />
      {sp.error && <p className="card cp-error">{sp.error}</p>}

      <StepFlow id="copy-listing">
        <Step label="1 · Their listing" hint="A best seller from your scans, or paste any Allegro, Amazon, AliExpress or Ceneo product address.">
          {ref ? (
            <div className="card cp-picked">
              <div>
                <span className="tag">{LISTING_SOURCE_NAME[ref.source]}</span>{" "}
                <b>{theirs?.data.title ?? picked?.name ?? ref.url}</b>
                {kw && <span className="muted"> · found for “{kw}”</span>}
              </div>
              <ReadStatus state={state} what="their listing">
                {(state.state === "ready" || state.state === "failed") && <form action={readListing}><Hidden sp={sp} /><button className="btn btn-sm btn-ghost" type="submit">Read again</button></form>}
              </ReadStatus>
              <Link className="link" href="/copy/listing">Pick another</Link>
            </div>
          ) : (
            <>
              <form action={readListing} className="card bs-filter">
                <div className="az-card-head"><h3>Paste an address</h3><small className="muted">Allegro, Amazon, AliExpress or Ceneo product page</small></div>
                <div className="az-search-row">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.07 0l3-3a5 5 0 0 0-7.07-7.07l-1.5 1.5M14 11a5 5 0 0 0-7.07 0l-3 3a5 5 0 0 0 7.07 7.07l1.5-1.5" /></svg>
                  <input name="offer" placeholder="https://allegro.pl/oferta/… or an Amazon / AliExpress / Ceneo product address" aria-label="Listing address" maxLength={600} />
                  <button className="btn" type="submit">Use this listing</button>
                </div>
              </form>
              <div className="card cp-pick">
                <div className="az-card-head"><h3>Or pick a best seller from your scans</h3>{choices.length > 0 && <small className="muted tabnum">{choices.length} found</small>}</div>
                {choices.length > 0 && <LiveFilter scope="cp-their-list" placeholder="Filter your scanned best sellers" choices={[{ attr: "kw", label: "All keywords", values: [...new Set(choices.map((c) => c.keyword))].sort().map((v) => ({ value: v, label: v })) }, { attr: "src", label: "All shops", values: [...new Set(choices.map((c) => c.source))].map((v) => ({ value: v, label: LISTING_SOURCE_NAME[v] })) }]} />}
              {!choices.length ? <p className="muted">No shop listings in your scans yet. Search a keyword in <Link className="link" href="/trends/explore">Market research</Link> first.</p> : (
                <table className="t cp-picklist" id="cp-their-list">
                  <thead><tr><th /><th style={{ textAlign: "left" }}>Listing</th><th>Shop</th><th className="num">Price</th><th className="num">Sold / reviews</th><th /></tr></thead>
                  <tbody>{choices.map((l) => (
                    <tr key={`${l.source}:${l.id}`} data-search={`${l.name} ${l.keyword}`} data-src={l.source} data-kw={l.keyword}>
                      <td>{l.image ? <img src={l.image} alt="" loading="lazy" referrerPolicy="no-referrer" className="cp-mini" /> : null}</td>
                      <td style={{ textAlign: "left" }}>{l.name}<br /><small className="muted">{l.keyword}</small></td>
                      <td><span className="tag">{LISTING_SOURCE_NAME[l.source]}</span></td>
                      <td className="num tabnum">{l.price === null ? "—" : money(l.price, null)}</td>
                      <td className="num tabnum">{l.units !== null ? int(l.units) : "—"}{l.reviews ? <small className="muted"> · {int(l.reviews)}★</small> : null}</td>
                      <td className="num"><Link className="btn btn-sm" href={`/copy/listing?offer=${encodeURIComponent(l.url)}&kw=${encodeURIComponent(l.keyword)}`}>Copy</Link></td>
                    </tr>
                  ))}</tbody>
                </table>
              )}
              </div>
            </>
          )}
        </Step>

        <Step label="2 · Their product page" hint="Everything on their page, what we counted, and the AI's view of why it sells.">
          {!theirs ? <p className="muted">{ref ? "Waiting for their listing to be read." : "Pick their listing first."}</p> : (
            <>
              <ListingCard l={theirs.data} who={`Best seller · ${LISTING_SOURCE_NAME[ref!.source]}`} />
              {counted && <Counted r={counted} />}
              <form action={analyseListing}><Hidden sp={{ ...sp, kw: kw ?? undefined }} /><PendingSubmit label={analysis ? "Analyse again" : "Why does it sell?"} pending="Analysing…" />{analysis && <small className="muted"> · analysed {new Date(analysis.at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</small>}</form>
              {analysis && <div id="cp-analysis" className="cp-anchor"><Analysis a={analysis.ai} />{sp.go === "cp-analysis" && <ScrollTo id="cp-analysis" />}</div>}
            </>
          )}
        </Step>

        <Step label="3 · Go deeper: your listing" hint="Optional. Pick one of your Allegro offers or shop products to copy what works into it. Closest names first.">
          {!ref ? <p className="muted">Pick their listing first.</p> : !mineList.length ? <p className="muted">No Allegro offers or shop products yet. Connect Allegro or the WooCommerce plugin under <Link className="link" href="/connections">Connections</Link>.</p> : (
            <MinePicker list={mineList} chosen={sp.mine} href={mineHref} verb="Compare" />
          )}
          {yoursError && <p className="cp-error">Your listing could not be read: {yoursError}</p>}
        </Step>

        <Step label="4 · Side by side" hint="Counted from both pages: nothing here is guessed.">
          {!theirs || !yours ? <p className="muted">{!theirs ? "Waiting for their listing to be read." : "Choose your listing above."}</p> : (
            <>
              {cmp && <Comparison cmp={cmp} />}
              <div className="cp-side"><ListingCard l={theirs.data} who="Best seller" /><ListingCard l={yours} who="Yours" /></div>
            </>
          )}
        </Step>

        <Step label="5 · What to copy" hint="The AI writes your own version from the comparison: titles, description, parameters, photos.">
          {!cmp ? <p className="muted">Available once both listings are read.</p> : (
            <>
              <form action={adviseListing}><Hidden sp={{ ...sp, kw: kw ?? undefined }} /><PendingSubmit label={brief ? "Write new suggestions" : "Write suggestions"} pending="Writing suggestions…" />{brief && <small className="muted"> · last written {new Date(brief.at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</small>}</form>
              {brief && <div id="cp-suggestions" className="cp-anchor"><Advice a={brief.ai} />{sp.go === "cp-suggestions" && <ScrollTo id="cp-suggestions" />}</div>}
            </>
          )}
        </Step>
      </StepFlow>
    </>
  );
}
