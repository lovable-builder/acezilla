import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { matchesNiche, pickComplaintSearches, type CustomerVoice, type OwnVoice } from "@acezilla/models";
import { complaintSearches, youtubeVoice } from "@/lib/signals";

/**
 * Everything buyers say about a niche, gathered for one AI market analysis: complaint searches and YouTube comments are
 * read live (free / official API), your own reviews, ratings and returns come from the customer_voice table. Every part
 * fails soft: a missing source leaves its list empty.
 */
export async function loadCustomerVoice(supabase: SupabaseClient, workspaceId: string, keywords: string[]): Promise<CustomerVoice> {
  const main = keywords[0] ?? "";
  const [searches, yt, ownRes] = await Promise.all([
    complaintSearches(keywords).catch(() => [] as string[][]),
    youtubeVoice(main).catch(() => ({ videos: [], comments: [] })),
    supabase.from("customer_voice").select("platform,kind,product,rating,positive,body,at").eq("workspace_id", workspaceId).order("at", { ascending: false }).limit(1000),
  ]);
  const all: OwnVoice[] = (ownRes.data ?? []).map((r) => ({ platform: r.platform as OwnVoice["platform"], kind: r.kind as OwnVoice["kind"], product: (r.product as string | null) ?? null, rating: (r.rating as number | null) ?? null, positive: (r.positive as boolean | null) ?? null, body: (r.body as string) ?? "", at: r.at as string }));
  // Reviews and returns name a product, so only this niche's count. Allegro seller ratings name none: keep the ones with text
  // (they describe the shop and the delivery, which matters for any niche sold there).
  const own = all.filter((o) => (o.product ? matchesNiche(o.product, keywords) : o.kind === "rating" && o.body.length > 0));
  return { complaintSearches: pickComplaintSearches(searches, keywords), videos: yt.videos, comments: yt.comments, own, ownTotal: all.length };
}
