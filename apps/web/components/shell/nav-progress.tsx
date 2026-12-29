"use client";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";

/**
 * Click feedback for every link in the app. The moment you click a link to another page (or another tab of this page) a thin
 * accent bar runs at the top and the clicked link dims, until the new page is on screen. While that is happening `navBusy()`
 * is true, and the pages that re-read themselves every few seconds (scan progress, SEO audits, Copy reads) skip their
 * refresh, so a refresh can never cancel your click.
 */
let busySince = 0;
export const navBusy = () => busySince > 0 && Date.now() - busySince < 10_000;

export function NavProgress() {
  const path = usePathname();
  const search = useSearchParams();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.target && a.target !== "_self" || a.hasAttribute("download")) return;
      const url = new URL(a.href, location.href);
      if (url.origin !== location.origin || url.pathname.startsWith("/api/")) return;
      if (url.pathname === location.pathname && url.search === location.search) return;
      busySince = Date.now();
      document.querySelectorAll("a.az-busy").forEach((x) => x.classList.remove("az-busy"));
      a.classList.add("az-busy");
      setBusy(true);
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  // The new page is here: stop the bar.
  useEffect(() => {
    busySince = 0;
    setBusy(false);
    document.querySelectorAll("a.az-busy").forEach((x) => x.classList.remove("az-busy"));
  }, [path, search]);

  // Never spin forever (a failed load): give up after 10 seconds.
  useEffect(() => {
    if (!busy) return;
    const t = setTimeout(() => { busySince = 0; setBusy(false); document.querySelectorAll("a.az-busy").forEach((x) => x.classList.remove("az-busy")); }, 10_000);
    return () => clearTimeout(t);
  }, [busy]);

  return busy ? <div className="az-navbar" role="progressbar" aria-label="Opening page" /> : null;
}
