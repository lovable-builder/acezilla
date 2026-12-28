import Link from "next/link";
import { adRef, listingRef } from "@acezilla/models";

/** "Copy" next to a best seller or an ad: opens the Copy tab with that one item picked. Nothing shows for items it cannot read. */
export function CopyLink({ url, keyword, className = "link" }: { url: string | null; keyword?: string; className?: string }) {
  if (!url) return null;
  const kw = keyword ? `&kw=${encodeURIComponent(keyword)}` : "";
  const ad = adRef(url);
  if (ad) return <Link className={className} href={`/copy/ad?ad=${encodeURIComponent(ad.url)}${kw}`} title="Take this ad apart and write your version">Copy</Link>;
  const l = listingRef(url);
  if (l) return <Link className={className} href={`/copy/listing?offer=${encodeURIComponent(l.url)}${kw}`} title="Compare this listing with yours">Copy</Link>;
  return null;
}
