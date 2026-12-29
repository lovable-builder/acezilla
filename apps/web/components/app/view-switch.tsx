import Link from "next/link";

export interface ViewItem { href: string; title: string; desc: string; on: boolean }

/** Big, hard-to-miss switch between the views of one page: one card per view, the open one in the accent colour. */
export function ViewSwitch({ items, label }: { items: ViewItem[]; label: string }) {
  return (
    <nav className="az-views" aria-label={label} style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}>
      {items.map((i) => (
        <Link key={i.href} href={i.href} className={`az-view${i.on ? " on" : ""}`} aria-current={i.on ? "page" : undefined}>
          <span className="az-view-top"><b>{i.title}</b>{i.on ? <span className="az-view-here">Showing</span> : <span className="az-view-go" aria-hidden="true">Open →</span>}</span>
          <span className="az-view-desc">{i.desc}</span>
        </Link>
      ))}
    </nav>
  );
}

export function CopyTabs({ on }: { on: "listing" | "ad" }) {
  return (
    <ViewSwitch label="Copy view" items={[
      { href: "/copy/listing", title: "Copy a best seller", desc: "Read a best-selling listing, see why it sells, and write your own version.", on: on === "listing" },
      { href: "/copy/ad", title: "Copy an ad", desc: "Read a competitor ad and the page behind it, then write your ad with the same strategy.", on: on === "ad" },
    ]} />
  );
}

export function RadarTabs({ on }: { on: "here" | "abroad" }) {
  return (
    <ViewSwitch label="Trend radar view" items={[
      { href: "/trends/radar", title: "Here now", desc: "What is starting to rise in your market, read every morning.", on: on === "here" },
      { href: "/trends/abroad", title: "Coming from abroad", desc: "Rising in the US and the UK, not here yet: stock up before it arrives.", on: on === "abroad" },
    ]} />
  );
}
