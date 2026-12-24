"use client";
import { useSearchParams } from "next/navigation";
import { KeywordSearch } from "./explorer";

export function KeywordSearchFromUrl() {
  const q = useSearchParams().get("q") ?? "";
  return <KeywordSearch key={q} initial={q} />;
}
