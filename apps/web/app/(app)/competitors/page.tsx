import { Suspense } from "react";
import Link from "next/link";
import { getWorkspaceContext } from "@/lib/workspace";
import { CompetitorSearchFromUrl } from "@/components/trends/explorer-url";
import { CompetitorsTab } from "@/components/trends/research-tabs";

/**
 * Competitor research, kept apart from Market research: you type a company name or a website, and the scanner looks that
 * competitor up in the ad libraries. Market research only ever searches product keywords.
 */
export default async function CompetitorResearch({ searchParams }: { searchParams: Promise<{ w?: string }> }) {
  const { w } = await searchParams;
  const { supabase, current } = await getWorkspaceContext();
  if (!current) return null;
  return (
    <>
      <header className="az-pagehead">
        <div>
          <div className="eyebrow">Intelligence</div>
          <h1 className="page">Competitor research</h1>
          <p className="sub">Type a competitor&apos;s company name or website to see their ads in {current.country === "DE" ? "Germany" : "Poland"}. A website is looked up on Google Ads Transparency, the Meta Ad Library and the TikTok Ad Library; a company name on Meta and TikTok. Product keywords go in Market research.</p>
        </div>
        <Link href="/connections/scanner" className="btn btn-sm btn-ghost">Scanner</Link>
      </header>
      <Suspense fallback={null}><CompetitorSearchFromUrl /></Suspense>
      <CompetitorsTab supabase={supabase} ws={current.id} selected={w ?? null} />
    </>
  );
}
