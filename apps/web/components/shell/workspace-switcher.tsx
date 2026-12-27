"use client";
import Link from "next/link";
import { useRef } from "react";
import { switchWorkspace } from "@/app/actions";

export function WorkspaceSwitcher({ workspaces, currentId }: { workspaces: { id: string; name: string; market_of?: string | null }[]; currentId: string }) {
  const form = useRef<HTMLFormElement>(null);
  // Market workspaces (a shop's Germany research) are reached with the flags, not listed here.
  const shops = workspaces.filter((w) => !w.market_of);
  const current = workspaces.find((w) => w.id === currentId);
  const shopId = current?.market_of ?? currentId;
  return (
    <form ref={form} action={switchWorkspace} className="ws-switch">
      <label className="eyebrow" htmlFor="ws">Workspace</label>
      <select key={shopId} id="ws" name="workspace" defaultValue={shopId} onChange={() => form.current?.requestSubmit()} className="field" style={{ padding: "8px 10px" }}>
        {shops.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
      </select>
      <Link href="/workspace" className="eyebrow" style={{ color: "var(--accent-ink)" }}>Manage workspaces</Link>
    </form>
  );
}
