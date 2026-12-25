/**
 * Voice of the customer for a niche: what people complain about, praise and ask. Three sources, none of them per-product
 * scraping:
 *  - complaint searches: Google autocomplete for the niche keyword plus complaint words ("opinie", "nie działa", ...);
 *  - YouTube comments under the most relevant Polish videos for the niche (official YouTube Data API);
 *  - your own buyers: WooCommerce reviews, Allegro seller ratings and Allegro return reasons.
 * Text from all of them is untrusted: it only ever reaches the AI inside data blocks.
 */
import { cleanLine } from "./ai";

/** Words Poles type after a product when something is wrong, or before they buy. */
export const COMPLAINT_TAILS = ["opinie", "problem", "nie działa", "wady", "głośny", "awaria", "czy warto", "zwrot"] as const;

export interface VoiceComment { text: string; likes: number; video: string }
export interface VoiceVideo { title: string; views: number | null; comments: number | null }
export interface OwnVoice { platform: "woocommerce" | "allegro"; kind: "review" | "rating" | "return"; product: string | null; rating: number | null; positive: boolean | null; body: string; at: string }
export interface CustomerVoice {
  complaintSearches: string[];
  videos: VoiceVideo[];
  comments: VoiceComment[];
  own: OwnVoice[];
  /** How many of your own reviews, ratings and returns exist in total, before the niche filter. */
  ownTotal: number;
}

/** Plain lower-case words of a phrase, Polish letters kept, short words dropped. */
export function words(s: string, min = 4): string[] {
  return s.toLowerCase().normalize("NFC").split(/[^a-ząćęłńóśźż0-9]+/i).filter((w) => w.length >= min);
}

/**
 * True when a product name belongs to the niche: it shares a word (4+ letters) with one of the niche keywords. Polish
 * endings change ("wentylator"/"wentylatora"), so a shared stem of 5+ letters also counts.
 */
export function matchesNiche(name: string | null, keywords: string[]): boolean {
  if (!name) return false;
  const nw = words(name);
  const kw = new Set(keywords.flatMap((k) => words(k)));
  return nw.some((w) => kw.has(w) || [...kw].some((k) => k.length >= 5 && w.length >= 5 && (w.startsWith(k.slice(0, 5)) && k.startsWith(w.slice(0, 5)))));
}

/** The autocomplete answers to the complaint searches, without the bare keywords, de-duplicated, at most 40. */
export function pickComplaintSearches(lists: string[][], keywords: string[]): string[] {
  const out = new Set<string>();
  const base = new Set(keywords.map((k) => k.trim().toLowerCase()));
  for (const s of lists.flat()) {
    const t = s.trim().toLowerCase();
    if (!t || base.has(t)) continue;
    out.add(t);
  }
  return [...out].slice(0, 40);
}

/** The voice trimmed for the prompt: most-liked comments first, own feedback newest first, text cut short. */
export function voiceForPrompt(v: CustomerVoice | null) {
  if (!v) return { note: "No voice-of-customer data could be read." };
  const comments = [...v.comments].sort((a, b) => b.likes - a.likes).slice(0, 60).map((c) => ({ text: cleanLine(c.text, 240), likes: c.likes }));
  const own = [...v.own].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 60).map((o) => ({
    where: o.platform, kind: o.kind, product: o.product ? cleanLine(o.product, 80) : null, rating: o.rating, positive: o.positive, text: cleanLine(o.body, 240),
  }));
  return {
    complaint_searches: v.complaintSearches.map((s) => cleanLine(s, 90)),
    youtube_videos: v.videos.slice(0, 8).map((x) => ({ title: cleanLine(x.title, 100), views: x.views, comments: x.comments })),
    youtube_comments: comments,
    own_buyers_in_this_niche: own,
    own_feedback_total_all_products: v.ownTotal,
  };
}

/** True when there is anything at all to read. */
export const hasVoice = (v: CustomerVoice | null) => !!v && (v.complaintSearches.length + v.comments.length + v.own.length) > 0;

/**
 * TikTok's ad library matches the search against advertiser NAMES only. Short words ("z", "do", "led") match almost every
 * Polish company ("Sp. z o.o."), so they are dropped from the search; the phrase is sent only when nothing longer is left.
 */
export function tiktokTerm(keyword: string): string {
  const long = keyword.trim().split(/\s+/).filter((w) => w.length >= 4);
  return (long.length ? long.join(" ") : keyword.trim()).slice(0, 50);
}

/** True when a TikTok advertiser's name really belongs to the search: it contains the whole term or shares a word with it. */
export function tiktokAdvertiserMatches(term: string, advertiser: string | null | undefined): boolean {
  if (!advertiser) return false;
  const a = advertiser.toLowerCase();
  const t = term.trim().toLowerCase();
  if (t.length >= 3 && a.includes(t)) return true;
  return matchesNiche(advertiser, [term]);
}
