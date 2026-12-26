import { Card } from "@/components/ui/card";
import { DraftCard, loadDrafts } from "@/components/trends/drafts";

export const metadata = { title: "Budget draft history · acezilla" };
export const dynamic = "force-dynamic";

export default async function History() {
  const { current, items } = await loadDrafts(true);
  if (!current) return <Card>No workspace found for this account.</Card>;
  return (
    <>
      <div><h1 className="page" style={{ margin: 0 }}>Past budget drafts</h1><p className="sub">Every approval and rejection is also written to the audit log.</p></div>
      {items.length === 0 ? <div className="empty"><b>Nothing decided yet</b>Approved, applied and rejected drafts show up here.</div> : <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>{items.map((d) => <DraftCard key={d.id} d={d} />)}</div>}
    </>
  );
}
