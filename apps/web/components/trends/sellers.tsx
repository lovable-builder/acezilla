import Link from "next/link";
import { ViewSwitch } from "@/components/app/view-switch";
import type { MarketBrief } from "@acezilla/models";
import { marketName, unitsLabel, type SellerRow } from "@/lib/best-sellers";
import { int, money } from "@/lib/format";
import { CopyLink } from "./copy-link";

/** Best sellers has two views: the products found for your keywords, and everything that sells in whole categories. */
export function BestSellerTabs({ on }: { on: "keywords" | "everything" }) {
  return (
    <ViewSwitch label="Best sellers view" items={[
      { href: "/trends/best-sellers", title: "Your keywords", desc: "What sells for the keywords you research and track.", on: on === "keywords" },
      { href: "/trends/best-sellers/everything", title: "Everything", desc: "The top sellers in whole categories, whatever you track. Read weekly.", on: on === "everything" },
    ]} />
  );
}

/** One line per product: picture, title linked to the listing, pieces, price, rating. Pieces, never money, lead the row. */
export function SellerList({ rows, currency, showKeyword = true, country }: { rows: SellerRow[]; currency: string; showKeyword?: boolean; country?: string }) {
  if (!rows.length) return <p className="muted">Nothing scanned yet. Search a keyword in Market research, or press “Scan what’s missing” on its Niches tab.</p>;
  return (
    <ol className="sellers">
      {rows.map((r, i) => (
        <li key={`${r.market}-${r.id}`} className="seller">
          <span className="seller-rank tabnum">{i + 1}</span>
          {r.image ? <img className="seller-img" src={r.image} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <span className="seller-img seller-img-empty" aria-hidden="true">{marketName(r.market, country).slice(0, 1)}</span>}
          <div className="seller-main">
            {r.url ? <a href={r.url} target="_blank" rel="noopener noreferrer nofollow" className="seller-title">{r.name}</a> : <span className="seller-title">{r.name}</span>}
            <small className="muted">
              <span className="tag">{marketName(r.market, country)}</span>
              {r.sponsored ? <span className="tag">Sponsored</span> : null}
              {r.rating !== null ? ` ★ ${r.rating.toFixed(1)}` : ""}{r.reviews !== null && r.market !== "amazon" ? ` (${int(r.reviews)})` : ""}
              {showKeyword ? ` · found for “${r.keyword}”` : ""}
              {" "}<CopyLink url={r.url} keyword={r.keyword} className="link seller-copy" />
            </small>
          </div>
          <div className="seller-num">
            {r.units !== null ? <><b className="tabnum">{int(r.units)}</b><small className="muted">{unitsLabel(r)}{r.gain ? ` · +${int(r.gain)} since last scan` : ""}</small></> : <small className="muted">no sales figure</small>}
          </div>
          <div className="seller-num">
            {r.price !== null ? <><b className="tabnum">{money(r.price, currency)}</b>{r.origPrice !== null && r.origCurrency && r.origCurrency !== currency ? <small className="muted tabnum" title="The price as the shop showed it, converted at today's ECB rate">shown as {money(r.origPrice, r.origCurrency)}</small> : null}{r.units !== null && r.market !== "amazon" ? <small className="muted tabnum">≈ {money(r.price * r.units, currency)} revenue</small> : null}</> : null}
          </div>
        </li>
      ))}
    </ol>
  );
}

/** Ads that have been running the longest are usually the ones making money for the advertiser. */
export function AdList({ rows, country }: { rows: SellerRow[]; country?: string }) {
  if (!rows.length) return <p className="muted">No ads read yet. Tick “Meta ads” when you scan, or add competitor websites for Google.</p>;
  return (
    <ol className="sellers">
      {rows.map((r) => (
        <li key={`${r.market}-${r.id}`} className="seller seller-ad">
          {r.image ? <img className="seller-img" src={r.image} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <span className="seller-img seller-img-empty" aria-hidden="true">{marketName(r.market, country).slice(0, 1)}</span>}
          <div className="seller-main">
            {r.url ? <a href={r.url} target="_blank" rel="noopener noreferrer nofollow" className="seller-title">{r.name || "Advertiser"}</a> : <span className="seller-title">{r.name}</span>}
            <small className="muted"><span className="tag">{marketName(r.market, country)}</span> · “{r.keyword}”{r.started ? ` · running since ${r.started}` : ""} <CopyLink url={r.url} keyword={r.keyword} className="link seller-copy" /></small>
          </div>
          <div className="seller-num">{(r.market === "meta_ads" || r.market === "tiktok_ads" || r.market === "bing_ads") && r.units !== null ? <><b className="tabnum">{int(r.units)}</b><small className="muted">days running</small></> : null}</div>
        </li>
      ))}
    </ol>
  );
}

const MATCH: Record<string, string> = { exact: "[exact]", phrase: "\"phrase\"", broad: "broad" };

export function BriefView({ brief, day, basedOn }: { brief: MarketBrief; day: string; basedOn?: { sellers: number; metaKeywords: number; competitors: number; hashtags: number } }) {
  return (
    <div className="brief">
      <p className="brief-summary">{brief.summary}</p>
      <small className="muted">Written {day}{basedOn ? ` from ${basedOn.sellers} best sellers, ${basedOn.metaKeywords} Meta keyword scans, ${basedOn.competitors} Google competitors and ${basedOn.hashtags} TikTok hashtags` : ""}. Suggestions only: nothing is changed in your ad accounts.</small>
      <div className="grid2">
        <div>
          <h4>Keywords to bid on</h4>
          <ul className="brief-kw">{brief.keywords.map((k) => <li key={k.keyword}><span className={`prio prio-${k.priority}`}>{k.priority}</span><code>{MATCH[k.match]?.replace("phrase", k.keyword).replace("[exact]", `[${k.keyword}]`).replace("broad", k.keyword) ?? k.keyword}</code><small className="muted">{k.why}</small></li>)}</ul>
        </div>
        <div>
          <h4>Bidding plan</h4>
          <p>{brief.bidding.approach}</p>
          <ol className="brief-steps">{brief.bidding.steps.map((s) => <li key={s}>{s}</li>)}</ol>
          {brief.price.low !== null || brief.price.high !== null ? <><h4>Price that sells</h4><p className="tabnum">{brief.price.low ?? "?"}–{brief.price.high ?? "?"} PLN · <span className="muted">{brief.price.why}</span></p></> : null}
        </div>
      </div>
      <div className="grid2">
        <div><h4>Adjacent keywords worth testing</h4><ul className="brief-kw">{brief.adjacent.map((k) => <li key={k.keyword}><code>{k.keyword}</code><small className="muted">{k.why}</small></li>)}</ul></div>
        <div><h4>Negative keywords</h4><div className="tags">{brief.negatives.map((k) => <span key={k.keyword} className="tag" title={k.why}>−{k.keyword}</span>)}</div></div>
      </div>
      <div className="grid2">
        <div><h4>Title patterns the top sellers use</h4><ul>{brief.titles.map((t) => <li key={t}>{t}</li>)}</ul></div>
        <div><h4>Ad angles</h4><ul>{brief.angles.map((t) => <li key={t}>{t}</li>)}</ul></div>
      </div>
      {brief.next.length ? <><h4>Next steps</h4><ol className="brief-steps">{brief.next.map((t) => <li key={t}>{t}</li>)}</ol></> : null}
    </div>
  );
}
