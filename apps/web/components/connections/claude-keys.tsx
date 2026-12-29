"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { makeClaudeKey, revokeClaudeAccess } from "@/app/(app)/connections/claude/actions";

/** Make a personal key (shown once) for Claude Code. */
export function ClaudeKeyMaker({ url }: { url: string }) {
  const [token, setToken] = useState<string | null>(null);
  const [label, setLabel] = useState("Claude Code");
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <input className="field" style={{ maxWidth: 240 }} aria-label="Key name" value={label} onChange={(e) => setLabel(e.target.value)} />
        <Button size="sm" disabled={pending} onClick={() => start(async () => { const r = await makeClaudeKey(label); if (r.ok) { setToken(r.token); setErr(null); router.refresh(); } else setErr(r.error); })}>Make a key</Button>
      </div>
      {token && (
        <div className="panel" style={{ background: "var(--accent-soft)" }}>
          <b>Copy this now. The key is shown only once.</b>
          <small>Run this in a terminal (it adds acezilla to Claude Code for all your projects):</small>
          <code className="tabnum" style={{ wordBreak: "break-all", fontSize: 13 }}>{`claude mcp add --transport http --scope user acezilla ${url} --header "Authorization: Bearer ${token}"`}</code>
          <small>Anyone with this key can read your acezilla data. Stop it below if it leaks.</small>
        </div>
      )}
      {err && <div className="flash flash-err" role="alert">{err}</div>}
    </div>
  );
}

export function RevokeClaude({ id }: { id: string }) {
  const [pending, start] = useTransition();
  const router = useRouter();
  return <button className="btn btn-sm btn-ghost" disabled={pending} onClick={() => start(async () => { await revokeClaudeAccess(id); router.refresh(); })}>Stop</button>;
}
