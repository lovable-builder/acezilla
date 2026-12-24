"use client";
import { BrandMark } from "@/components/brand/brand-mark";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { NAV, itemFor } from "./nav";
import { ThemeToggle } from "./theme-toggle";
import { WorkspaceSwitcher } from "./workspace-switcher";
import type { Loop, NodeState } from "@/lib/loop";

interface Props {
  children: React.ReactNode;
  workspaces: { id: string; name: string }[];
  currentId: string | null;
  email: string | null;
  loop: Loop | null;
}

const ICON: Record<NodeState, string> = { ok: "●", needs: "◉", waiting: "○", problem: "▲" };
const WORD: Record<NodeState, string> = { ok: "ok", needs: "needs you", waiting: "waiting", problem: "problem" };

export function Shell({ children, workspaces, currentId, email, loop }: Props) {
  const path = usePathname();
  const here = itemFor(path);
  const tabs = here?.tabs;
  const activeTab = tabs?.filter((t) => path === t.href || path.startsWith(`${t.href}/`)).sort((a, b) => b.href.length - a.href.length)[0]?.href;
  return (
    <div className="app">
      <header className="topnav">
        <Link href="/dashboard" className="logo"><BrandMark size={28} /><span className="logo-word">acezilla</span></Link>
        <nav className="topnav-links" aria-label="Main">
          {NAV.map((i) => <Link key={i.href} href={i.href} className={`navlink${here?.href === i.href ? " active" : ""}`} aria-current={here?.href === i.href ? "page" : undefined}>{i.name}</Link>)}
        </nav>
        <div className="topnav-right">
          {currentId && <WorkspaceSwitcher workspaces={workspaces} currentId={currentId} />}
          <span className="badge" title="acezilla only reads your accounts. Nothing changes in a live campaign until you change it yourself.">Suggest-only</span>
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
      </header>
      {loop && (
        <div className="loopbar" role="navigation" aria-label="The loop">
          <ol>
            {loop.nodes.map((n, i) => (
              <li key={n.key}>
                <Link href={n.href} className={`loopnode ls-${n.state}`}>
                  <span className="ln-top"><span aria-hidden="true">{ICON[n.state]}</span> <b>{i + 1} {n.label}</b></span>
                  <span className="ln-sub"><span className="sr">{WORD[n.state]}: </span>{n.text}</span>
                </Link>
                {i < 3 && <span className="arrow" aria-hidden="true">→</span>}
              </li>
            ))}
          </ol>
          <Link href="/sales/hit-rate" className="loopback" title="How often the trend call matched what sold">↺ Hit rate <b className="tabnum">{loop.hitRate === null ? "not enough data" : `${Math.round(loop.hitRate * 100)}%`}</b></Link>
        </div>
      )}
      <main className="content">
        {tabs && tabs.length > 1 && (
          <nav className="tabs" aria-label="Pages in this section">
            {tabs.map((t) => { const on = t.href === activeTab; return <Link key={t.href} href={t.href} className={on ? "on" : ""} aria-current={on ? "page" : undefined}>{t.name}</Link>; })}
          </nav>
        )}
        {children}
      </main>
    </div>
  );
}
