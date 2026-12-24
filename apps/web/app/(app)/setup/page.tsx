import { getWorkspaceContext } from "@/lib/workspace";
import { ensureCategories } from "@/lib/trends";
import { Card } from "@/components/ui/card";
import { mapProduct, saveCategory } from "./actions";

export const metadata = { title: "Categories · acezilla" };
export const dynamic = "force-dynamic";

export default async function Categories() {
  const { supabase, current } = await getWorkspaceContext();
  if (!current) return <Card>No workspace found for this account.</Card>;
  const cats = await ensureCategories(supabase, current.id);
  const [{ data: lines }, { data: maps }] = await Promise.all([
    supabase.from("order_line").select("platform,offer_id,name").eq("workspace_id", current.id).limit(5000),
    supabase.from("product_category").select("source,external_id,category_id").eq("workspace_id", current.id),
  ]);
  const mapOf = new Map((maps ?? []).map((m) => [`${m.source}:${m.external_id}`, m.category_id as string]));
  const offers = new Map<string, { platform: string; id: string; name: string }>();
  for (const l of lines ?? []) offers.set(`${l.platform}:${l.offer_id}`, { platform: l.platform as string, id: l.offer_id as string, name: l.name as string });
  return (
    <>
      <div><h1 className="page" style={{ margin: 0 }}>Categories</h1><p className="sub">The niches the radar watches. Keywords are used to match your products and campaigns to a niche. Wikipedia articles feed the free interest signal.</p></div>
      <div className="grid2">
        {cats.map((c) => (
          <form key={c.id} action={saveCategory} className="panel">
            <input type="hidden" name="id" value={c.id} />
            <h3>{c.name}</h3>
            <label className="muted" htmlFor={`k-${c.id}`}>Keywords (one per line or comma separated)</label>
            <textarea id={`k-${c.id}`} name="keywords" className="field" rows={4} defaultValue={c.keywords.join("\n")} />
            <label className="muted" htmlFor={`w-${c.id}`}>Wikipedia article titles</label>
            <textarea id={`w-${c.id}`} name="wiki" className="field" rows={2} defaultValue={c.wiki_articles.join("\n")} />
            <button className="btn btn-sm" style={{ width: "fit-content" }}>Save</button>
          </form>
        ))}
      </div>
      <section className="panel">
        <h3>Products and their niche</h3>
        {offers.size === 0 ? <span className="muted">No products yet. They appear after the first Allegro sync.</span> : [...offers.entries()].slice(0, 200).map(([k, o]) => (
          <form key={k} action={mapProduct} className="rowline">
            <input type="hidden" name="source" value={o.platform} /><input type="hidden" name="external_id" value={o.id} />
            <span style={{ flex: 1, minWidth: 220 }}>{o.name}</span>
            <select name="category_id" className="field" defaultValue={mapOf.get(k) ?? ""} style={{ maxWidth: 260 }} aria-label={`Niche for ${o.name}`}>
              {!mapOf.has(k) && <option value="" disabled>Not matched yet</option>}
              {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            <button className="btn btn-sm btn-ghost">Save</button>
          </form>
        ))}
      </section>
    </>
  );
}
