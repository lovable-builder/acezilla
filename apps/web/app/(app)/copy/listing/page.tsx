import Link from "next/link";
import { LISTING_SOURCE_NAME, compareListings, listingRef, type ListingAdvice, type ListingComparison, type ListingFacts } from "@acezilla/models";
import { Step, StepFlow } from "@/components/app/step-flow";
import { CopyButton } from "@/components/seo/copy-button";
import { loadMyListings, loadPickables, loadRead, queueRead, rankByTitle, readMyListing, readState, searchWords, type ReadState } from "@/lib/copy";
import { createAdminClient } from "@/lib/supabase/admin";
import { getWorkspaceContext } from "@/lib/workspace";
import { int } from "@/lib/format";
import { adviseListing, readListing } from "../actions";
import { ReadStatus } from "../read-status";

export const metadata = { title: "Copy a best seller · acezilla" };
export const dynamic = "force-dynamic";

type SP = { offer?: string; mine?: string; kw?: string; q?: string; brief?: string; error?: string };
const money = (v: number | null, c: string | null) => (v === null ? "—" : `${v.toLocaleString("pl-PL", { minimumFractionDigits: v % 1 ? 2 : 0, maximumFractionDigits: 2 })} ${c ?? "zł"}`);
const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ł/g, "l");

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
  let state: ReadState = ref ? await readState(supabase, current.id, "listing", key, theirs?.at ?? null) : { state: "none" };
  if (ref && state.state === "none") { await queueRead(admin, current.id, "listing", key, ref.url); state = { state: "waiting", since: new Date().toISOString() }; }

  const mineList = rankByTitle(await loadMyListings(supabase, shopWs), theirs?.data.title ?? picked?.name ?? "");
  const [channel, myId] = (sp.mine ?? "").split(":");
  let yours: ListingFacts | null = null;
  let yoursError: string | null = null;
  if (channel && myId) { try { yours = await readMyListing(admin, shopWs, channel, myId); } catch (e) { yoursError = e instanceof Error ? e.message : "Your listing could not be read"; } }
  const cmp = theirs && yours ? compareListings(theirs.data, yours, await searchWords(supabase, current.id, kw), { titleMax: channel === "allegro" ? 75 : 120 }) : null;

  const briefQ = supabase.from("copy_brief").select("id,ai,created_at").eq("workspace_id", current.id).eq("kind", "listing");
  const { data: briefRows } = ref && sp.mine ? await (sp.brief ? briefQ.eq("id", sp.brief) : briefQ.contains("subject", { theirs: key, mine: sp.mine })).order("created_at", { ascending: false }).limit(1) : { data: null };
  const brief = briefRows?.[0] ? { ai: briefRows[0].ai as ListingAdvice, at: briefRows[0].created_at as string } : null;

  const words = fold(sp.q ?? "").split(/\s+/).filter((w) => w.length >= 2);
  const choices = listings.filter((l) => !words.length || words.every((w) => fold(`${l.name} ${l.keyword}`).includes(w)))
    .sort((a, b) => (b.units ?? -1) - (a.units ?? -1) || (b.reviews ?? -1) - (a.reviews ?? -1)).slice(0, 40);

  return (
    <>
      <header className="az-pagehead">
        <div>
          <h1 className="page">Copy a best seller</h1>
          <p className="sub">Pick one best-selling listing and one of yours. acezilla reads theirs in full in your Chrome, sets the two side by side, and writes what to change in yours.</p>
        </div>
      </header>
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
              <form action={readListing} className="card az-search-row">
                <input name="offer" placeholder="https://allegro.pl/oferta/… or an Amazon / AliExpress / Ceneo product address" aria-label="Listing address" maxLength={600} />
                <button className="btn" type="submit">Use this listing</button>
              </form>
              <form method="get" action="/copy/listing" className="cp-filter"><input name="q" defaultValue={sp.q ?? ""} placeholder="Filter your scanned best sellers" aria-label="Filter" maxLength={80} /><button className="btn btn-sm btn-ghost" type="submit">Filter</button></form>
              {!choices.length ? <p className="muted">No shop listings in your scans yet. Search a keyword in <Link className="link" href="/trends/explore">Market research</Link> first.</p> : (
                <table className="t cp-picklist">
                  <thead><tr><th /><th style={{ textAlign: "left" }}>Listing</th><th>Shop</th><th className="num">Price</th><th className="num">Sold / reviews</th><th /></tr></thead>
                  <tbody>{choices.map((l) => (
                    <tr key={`${l.source}:${l.id}`}>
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
            </>
          )}
        </Step>

        <Step label="2 · Your listing" hint="Your Allegro offers and shop products, closest names first.">
          {!ref ? <p className="muted">Pick their listing first.</p> : !mineList.length ? <p className="muted">No Allegro offers or shop products yet. Connect Allegro or the WooCommerce plugin under <Link className="link" href="/connections">Connections</Link>.</p> : (
            <form method="get" action="/copy/listing" className="card az-search-row">
              <Hidden sp={sp} skip={["mine"]} />
              <select name="mine" defaultValue={sp.mine ?? ""} aria-label="Your listing" className="field">
                <option value="" disabled>Choose your listing…</option>
                {mineList.slice(0, 400).map((m) => <option key={`${m.channel}:${m.id}`} value={`${m.channel}:${m.id}`}>{m.channel === "allegro" ? "Allegro" : "Shop"} · {m.name.slice(0, 90)}{m.price !== null ? ` · ${m.price} zł` : ""}</option>)}
              </select>
              <button className="btn" type="submit">Compare</button>
            </form>
          )}
          {yoursError && <p className="cp-error">Your listing could not be read: {yoursError}</p>}
        </Step>

        <Step label="3 · Side by side" hint="Counted from both pages: nothing here is guessed.">
          {!theirs || !yours ? <p className="muted">{!theirs ? "Waiting for their listing to be read." : "Choose your listing above."}</p> : (
            <>
              {cmp && <Comparison cmp={cmp} />}
              <div className="cp-side"><ListingCard l={theirs.data} who="Best seller" /><ListingCard l={yours} who="Yours" /></div>
            </>
          )}
        </Step>

        <Step label="4 · What to copy" hint="The AI writes your own version from the comparison: titles, description, parameters, photos.">
          {!cmp ? <p className="muted">Available once both listings are read.</p> : (
            <>
              <form action={adviseListing}><Hidden sp={{ ...sp, kw: kw ?? undefined }} /><button className="btn" type="submit">{brief ? "Write new suggestions" : "Write suggestions"}</button>{brief && <small className="muted"> · last written {new Date(brief.at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</small>}</form>
              {brief && <Advice a={brief.ai} />}
            </>
          )}
        </Step>
      </StepFlow>
    </>
  );
}
