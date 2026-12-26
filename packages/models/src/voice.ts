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
/** A forum thread found for the niche (Elektroda, Wykop, Reddit): its title and Google's snippet. */
export interface ForumThread { title: string; text: string; site: string }
export interface VoiceVideo { title: string; views: number | null; comments: number | null }
export interface OwnVoice { platform: "woocommerce" | "allegro"; kind: "review" | "rating" | "return"; product: string | null; rating: number | null; positive: boolean | null; body: string; at: string }
export interface CustomerVoice {
  complaintSearches: string[];
  videos: VoiceVideo[];
  comments: VoiceComment[];
  own: OwnVoice[];
  /** Forum threads from the scanner (optional: older analyses have none). */
  forums?: ForumThread[];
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
    forum_threads: (v.forums ?? []).slice(0, 30).map((f) => ({ site: f.site, title: cleanLine(f.title, 120), snippet: cleanLine(f.text, 240) })),
    own_feedback_total_all_products: v.ownTotal,
  };
}

/** True when there is anything at all to read. */
export const hasVoice = (v: CustomerVoice | null) => !!v && (v.complaintSearches.length + v.comments.length + v.own.length + (v.forums?.length ?? 0)) > 0;

/** Words in company names that say nothing about who the company is ("Leroy Merlin Polska" and "Belineli Polska" share "polska"). */
const GENERIC = new Set(["polska", "poland", "polski", "group", "grupa", "shop", "sklep", "store", "official", "oficjalny", "company", "gmbh", "limited", "spółka", "europe", "online", "global", "international", "trade", "trading"]);
const meaningful = (s: string) => s.trim().split(/\s+/).filter((w) => w.length >= 4 && !GENERIC.has(w.toLowerCase().replace(/[^a-ząćęłńóśźż0-9]/g, "")));

/**
 * TikTok's ad library matches the search against advertiser NAMES only. Short words ("z", "do", "led") match almost every
 * Polish company ("Sp. z o.o."), and words like "Polska" match thousands, so both are dropped from the search; the phrase is
 * sent as it is only when nothing else is left.
 */
export function tiktokTerm(keyword: string): string {
  const long = meaningful(keyword);
  return (long.length ? long.join(" ") : keyword.trim()).slice(0, 50);
}

/** True when a TikTok advertiser's name really belongs to the search: it contains the whole term or shares a real word with it. */
export function tiktokAdvertiserMatches(term: string, advertiser: string | null | undefined): boolean {
  if (!advertiser) return false;
  const a = advertiser.toLowerCase();
  const t = term.trim().toLowerCase();
  if (t.length >= 3 && a.includes(t)) return true;
  const core = meaningful(term).join(" ");
  if (core.length >= 3 && a.includes(core.toLowerCase())) return true;
  return core ? matchesNiche(meaningful(advertiser).join(" "), [core]) : false;
}

/**
 * True when an ad really talks about the keyword: every word of 3+ letters in the keyword (all of them for up to 2 words,
 * at least 60% for longer phrases) appears in the ad's text or advertiser name, allowing Polish endings ("sanki
 * plastikowe" matches "plastikowa sanka" and "sankach"). Meta's library search also matches words it reads in images
 * and loose fields, so this keeps leaflets, car services and the like out of a product's ads.
 */
export function adMentions(keyword: string, adText: string | null | undefined): boolean {
  if (!adText) return false;
  const words = keyword.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3);
  if (!words.length) return true;
  const hay = adText.toLowerCase();
  const stem = (w: string) => (/^\p{N}+$/u.test(w) ? w : w.slice(0, Math.max(4, w.length - 2)));
  const hit = words.filter((w) => hay.includes(stem(w))).length;
  return words.length <= 2 ? hit === words.length : hit >= Math.ceil(words.length * 0.6);
}

/** The advertisers behind a Meta ad scan, most ads first, without placeholders: the shops to look up on TikTok next. */
export function metaAdvertisers(offers: { name?: string | null }[], max = 6): string[] {
  const n = new Map<string, { name: string; c: number }>();
  for (const o of offers) {
    const name = (o.name ?? "").trim();
    if (name.length < 3 || /^(ad|ads|reklama|sponsored|sponsorowane|unknown advertiser|tiktok advertiser)$/i.test(name) || !meaningful(name).length) continue;
    const k = name.toLowerCase();
    const p = n.get(k); if (p) p.c++; else n.set(k, { name, c: 1 });
  }
  return [...n.values()].sort((a, b) => b.c - a.c).slice(0, max).map((x) => x.name);
}

/**
 * A simpler phrase for the ad libraries when a long keyword finds no ads there. Meta and TikTok match long phrases badly
 * ("wentylator sufitowy z oświetleniem" finds nothing, "wentylator z oświetleniem" finds the ads), so describing words
 * (Polish adjectives such as sufitowy, plastikowe, drewniana) after the first word are dropped. Keywords of 1-2 words, or
 * with nothing to drop, come back unchanged; at least 2 words always stay.
 */
export function adSearchTerm(keyword: string): string {
  const all = keyword.trim().split(/\s+/);
  if (all.length < 3) return keyword.trim();
  const adjective = /(ow|ew|n|sk|ck|aln|iczn|yjn|ijn)(y|a|e|i|ego|ej|ym)$/i;
  const kept = all.filter((w, i) => i === 0 || w.length < 5 || !adjective.test(w));
  const real = kept.filter((w) => w.length >= 3);
  return real.length >= 2 ? kept.join(" ") : keyword.trim();
}

/** What a forum thread is about, from Polish (and English) words in its title and snippet. */
export const FORUM_THEMES = [
  { id: "problems", label: "Problems and faults", re: /nie dzia|awari|problem|psuj|zepsu|usterk|uszkodz|nie świec|nie włącz|migocz|mruga|broken|issue|not working/i },
  { id: "noise", label: "Noise", re: /głośn|hałas|szum|buczy|brzęcz|cich|noise|loud/i },
  { id: "price", label: "Price, is it worth it", re: /cen[aey]|tani|drog|czy warto|opłaca|zł\b|budżet|price|worth/i },
  { id: "choice", label: "Which one to buy", re: /polec|jaki|jaką|który|którą|wybra|ranking|vs\b|czy lepsz|recommend|best/i },
  { id: "install", label: "Installation and wiring", re: /montaż|zamontow|podłącz|instal|przewod|kabl|pilot|sterow|wiring|install/i },
  { id: "quality", label: "Quality and opinions", re: /opini|jakoś|recenz|trwał|wytrzyma|review|quality/i },
] as const;

export interface ForumTheme { id: string; label: string; count: number; share: number; example: string | null }

/** Sorts threads into themes (one thread can count for several); most talked-about first, empty themes left out. */
export function forumThemes(threads: { title: string; text?: string | null }[]): ForumTheme[] {
  const n = threads.length;
  return FORUM_THEMES.map((t) => {
    const hits = threads.filter((x) => t.re.test(`${x.title} ${x.text ?? ""}`));
    return { id: t.id, label: t.label, count: hits.length, share: n ? hits.length / n : 0, example: hits[0]?.title ?? null };
  }).filter((t) => t.count > 0).sort((a, b) => b.count - a.count);
}
