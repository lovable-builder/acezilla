import type { ReadState } from "@/lib/copy";
import { AutoRefresh } from "@/components/seo/auto-refresh";

/** One line on where the scanner is with a page, and a refresh every few seconds while it reads. */
export function ReadStatus({ state, what, children }: { state: ReadState; what: string; children?: React.ReactNode }) {
  const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  return (
    <div className={`cp-status cp-${state.state}`}>
      <AutoRefresh active={state.state === "waiting"} every={8000} />
      {state.state === "ready" && <span>✓ {what} read {when(state.at)}</span>}
      {state.state === "waiting" && <span><i className="cp-spin" aria-hidden="true" /> The scanner is reading {what} in your Chrome. Keep Chrome open; this page updates by itself.</span>}
      {state.state === "failed" && <span>✗ {state.error}</span>}
      {state.state === "none" && <span>Not read yet.</span>}
      {children}
    </div>
  );
}
