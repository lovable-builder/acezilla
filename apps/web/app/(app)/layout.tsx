import type { Metadata } from "next";
import { Shell } from "@/components/shell/shell";
import { getWorkspaceContext } from "@/lib/workspace";
import { loadPresence } from "@/lib/presence";
import { timed } from "@/lib/perf";
import { readFlash } from "@/lib/flash";
import { FlashToast } from "@/components/app/flash-toast";
import { MARKETS, marketOf } from "@acezilla/models";

export const metadata: Metadata = { robots: { index: false, follow: false } };

/** The signed-in app. Public pages (login, legal) live outside this group so they never touch the database. */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { supabase, workspaces, current } = await timed("layout: workspaces", getWorkspaceContext(), 400);
  const [claims, present, note] = await Promise.all([supabase.auth.getClaims(), current ? loadPresence(current.id) : Promise.resolve([]), readFlash()]);
  const email = (claims.data?.claims?.email as string | undefined) ?? null;
  return (
    <Shell workspaces={workspaces} currentId={current?.id ?? null} markets={Object.values(MARKETS).map(({ code, flag, name }) => ({ code, flag, name }))} market={marketOf(current?.country).code} email={email} present={present}>
      {children}
      <FlashToast flash={note} />
    </Shell>
  );
}
