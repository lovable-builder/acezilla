"use client";
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { navBusy } from "@/components/shell/nav-progress";

/** While an audit is running, re-fetch the page every 6 seconds (only while the tab is visible) so results appear on their own. */
export function AutoRefresh({ active, every = 6000 }: { active: boolean; every?: number }) {
  const router = useRouter();
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => { if (document.visibilityState === "visible" && !navBusy()) router.refresh(); }, every);
    return () => clearInterval(t);
  }, [active, router, every]);
  return null;
}
