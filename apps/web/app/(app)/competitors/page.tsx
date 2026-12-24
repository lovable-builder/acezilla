import { redirect } from "next/navigation";

/** Hidden while acezilla becomes a trend-intelligence tool (docs/TREND_INTELLIGENCE.md). The old address sends people to Home. */
export default function Page() {
  redirect("/dashboard");
}
