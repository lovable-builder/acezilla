"use client";
import { useSearchParams } from "next/navigation";
import { CompetitorSearch, KeywordSearch, type SearchMarket } from "./explorer";

/** Market research: the keyword search box, filled from ?q. */
export function KeywordSearchFromUrl({ market }: { market?: SearchMarket }) {
  const q = useSearchParams().get("q") ?? "";
  return <KeywordSearch key={q} initial={q} market={market} />;
}

/** Competitor research: the company-name-or-website search box, filled from ?q. */
export function CompetitorSearchFromUrl() {
  const q = useSearchParams().get("q") ?? "";
  return <CompetitorSearch key={q} initial={q} />;
}
