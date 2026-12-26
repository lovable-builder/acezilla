import { DraftCard, loadDrafts } from "@/components/trends/drafts";
import { Card } from "@/components/ui/card";

export const metadata = { title: "Budget drafts · acezilla" };
export const dynamic = "force-dynamic";
export default async function Decisions() {
  const { current, items } = await loadDrafts(false);
  if (!current) return <Card>No workspace found for this account.</Card>;
  return (
    <>
      <div><h1 className="page" style={{ margin: 0 }}>Budget drafts</h1><p className="sub">Ideas for moving budget, based on the trend scores. You approve or reject them here, then make the change in the ad platform yourself. acezilla never edits your ads.</p></div>
      {items.length === 0 ? (
        <div className="empty"><b>No drafts waiting</b>Drafts appear after a weekly trend score with medium or high confidence, and only when the numbers say a move is worth it.</div>
      ) : <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>{items.map((d) => <DraftCard key={d.id} d={d} />)}</div>}
    </>
  );
}
