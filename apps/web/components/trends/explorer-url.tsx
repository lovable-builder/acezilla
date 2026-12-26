"use client";
import { useSearchParams } from "next/navigation";
import { CompetitorSearch, KeywordSearch } from "./explorer";

/** Market research: the keyword search box, filled from ?q. */
export function KeywordSearchFromUrl() {
  const q = useSearchParams().get("q") ?? "";
  return <KeywordSearch key={q} initial={q} />;
}

/** Competitor research: the company-name-or-website search box, filled from ?q. */
export function CompetitorSearchFromUrl() {
  const q = useSearchParams().get("q") ?? "";
  return <CompetitorSearch key={q} initial={q} />;
}
