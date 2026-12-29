"use client";
import { BrandMark } from "@/components/brand/brand-mark";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { NavProgress } from "./nav-progress";
import { NAV, TABS, itemFor } from "./nav";
import { Icon } from "./icon";
import { ThemeToggle } from "./theme-toggle";
import { WorkspaceSwitcher } from "./workspace-switcher";
import { MarketSwitcher, type MarketChoice } from "./market-switcher";

interface Props {
  children: React.ReactNode;
  workspaces: { id: string; name: string; market_of: string | null }[];
  currentId: string | null;
  markets: MarketChoice[];
  market: string;
  email: string | null;
  /** Pages that have data; entries that need data and are not listed are hidden. */
  present: string[];
}

export function Shell({ children, workspaces, currentId, markets, market, email, present }: Props) {
  const path = usePathname();
  const here = itemFor(path);
  const shown = new Set(present);
  const groups = NAV.map((g) => ({ ...g, items: g.items.filter((i) => !i.needsData || shown.has(i.href)) })).filter((g) => g.items.length);
  const tabs = (here ? TABS[here.href] : undefined)?.filter((t) => t.always || shown.has(t.href));
  const activeTab = tabs?.filter((t) => path === t.href || path.startsWith(`${t.href}/`)).sort((a, b) => b.href.length - a.href.length)[0]?.href;
  // Phones: the sidebar is a drawer opened from the top bar. It closes on navigation and on Escape.
  const [open, setOpen] = useState(false);
  useEffect(() => { setOpen(false); }, [path]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => { document.removeEventListener("keydown", onKey); document.body.style.overflow = ""; };
  }, [open]);

  return (
    <div className="az">
      <Suspense fallback={null}><NavProgress /></Suspense>
      <header className="az-mbar">
        <button type="button" className="az-menu-btn" aria-label={open ? "Close menu" : "Open menu"} aria-expanded={open} aria-controls="az-side" onClick={() => setOpen((v) => !v)}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">{open ? <path d="M6 6l12 12M18 6L6 18" /> : <path d="M4 7h16M4 12h16M4 17h16" />}</svg>
        </button>
        <Link href="/dashboard" className="az-brand"><BrandMark size={24} /><span>acezilla</span></Link>
        {here && <span className="az-mbar-page">{here.name}</span>}
      </header>
      {open && <button type="button" className="az-scrim" aria-label="Close menu" onClick={() => setOpen(false)} />}
      <aside id="az-side" className={`az-side${open ? " open" : ""}`} aria-label="Main">
        <Link href="/dashboard" className="az-brand"><BrandMark size={26} /><span>acezilla</span></Link>
        {currentId && <div className="az-ws"><WorkspaceSwitcher workspaces={workspaces} currentId={currentId} /><MarketSwitcher markets={markets} active={market} /></div>}
        <nav className="az-nav">
          {groups.map((g) => (
            <div key={g.label} className="az-group">
              <div className="az-group-label">{g.label}</div>
              {g.items.map((i) => {
                const on = here?.href === i.href;
                return (
                  <Link key={i.href} href={i.href} className={`az-link${on ? " on" : ""}`} aria-current={on ? "page" : undefined}>
                    <Icon name={i.icon} /><span>{i.name}</span>
                  </Link>
                );
              })}
            </div>
          ))}
        </nav>
        <div className="az-foot">
          <span className="az-pill" title="acezilla only reads your accounts. Nothing changes in a live campaign until you change it yourself.">Suggest-only</span>
          <ThemeToggle />
          <details className="acct">
            <summary aria-label="Account">{(email ?? "?")[0]!.toUpperCase()}</summary>
            <div className="acct-menu">
              {email && <div className="muted" style={{ padding: "6px 10px" }}>{email}</div>}
              <Link href="/" className="acct-item">Website</Link>
              <form action="/auth/signout" method="post"><button className="acct-item">Sign out</button></form>
            </div>
          </details>
        </div>
      </aside>
      <div className="az-main">
        <main className="content">
          {tabs && tabs.length > 1 && (
            <nav className="tabs" aria-label="Pages in this section">
              {tabs.map((t) => { const on = t.href === activeTab; return <Link key={t.href} href={t.href} className={on ? "on" : ""} aria-current={on ? "page" : undefined}>{t.name}</Link>; })}
            </nav>
          )}
          {children}
        </main>
      </div>
    </div>
  );
}
