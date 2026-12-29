import { marginFromTotals, shiftDate } from "@acezilla/models";
import { getWorkspaceContext } from "@/lib/workspace";
import { loadAdRows, loadOfferProfit, todayUtc } from "@/lib/data";
import { cachedOrders } from "@/lib/cached";
import { Card } from "@/components/ui/card";
import { MoneyForm } from "@/components/money/money-form";

export const metadata = { title: "Money · acezilla" };
export const dynamic = "force-dynamic";

export default async function MoneyPage() {
  const { supabase, current } = await getWorkspaceContext();
  if (!current) return <Card>Create a workspace first.</Card>;
  const today = todayUtc();

  const rows = await loadAdRows(supabase, current.id);
  const end = rows.reduce((m, r) => (r.date > m ? r.date : m), "0000-00-00");
  const last = end === "0000-00-00" ? today : end;
  const [orders, { data: plan }, profit] = await Promise.all([
    cachedOrders(current.id, shiftDate(last, -89), last),
    supabase.from("strategy_plan").select("goal,stage,margin,cushion,aov,budget,nodes,shares").eq("workspace_id", current.id).maybeSingle(),
    loadOfferProfit(supabase, current.id, shiftDate(last, -89), last),
  ]);
  const aov = orders.length ? orders.reduce((s, o) => s + o.revenue, 0) / orders.length : 0;
  const spend28 = rows.filter((r) => r.date >= shiftDate(last, -27)).reduce((s, r) => s + r.spend, 0);
  const ownMargin = profit ? marginFromTotals(profit.totals, profit.missingCosts) : null;

  return (
    <>
      <div>
        <h1 className="page" style={{ margin: 0 }}>Your money</h1>
        <p className="sub">Four numbers decide what a good campaign is. Set them once and every decision, trend draft and ROAS check uses them.</p>
      </div>
      <MoneyForm
        currency={current.currency}
        initial={{
          margin: plan?.margin === null || plan?.margin === undefined ? null : Number(plan.margin),
          cushion: Number(plan?.cushion ?? 0.2), aov: plan?.aov ? Number(plan.aov) : null, budget: plan?.budget ? Number(plan.budget) : 0,
          goal: (plan?.goal as string) ?? "sales", stage: (plan?.stage as string) ?? "growing",
          nodes: (plan?.nodes as string[] | null) ?? [], shares: (plan?.shares as Record<string, number> | null) ?? {},
        }}
        suggested={{ margin: ownMargin, aov: Math.round(aov), budget: Math.round(spend28 * (30 / 28)), orders: orders.length }}
      />
    </>
  );
}
