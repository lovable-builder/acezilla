"use client";
import { BrandMark } from "@/components/brand/brand-mark";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { SignInButton } from "@clerk/nextjs";
import { createClient } from "@/lib/supabase/client";

export default function Login() {
  const router = useRouter();
  const [mode, setMode] = useState<"in" | "up">("in");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [info, setInfo] = useState(false);
  const [busy, setBusy] = useState(false);
  // Where to go after signing in (?next=, e.g. Claude's "Allow acezilla" page); only paths on this site.
  const [next, setNext] = useState("/dashboard");
  // Landing-page buttons link here with ?mode=signup
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    if (q.get("mode") === "signup") setMode("up");
    const n = q.get("next");
    if (n && n.startsWith("/") && !n.startsWith("//")) setNext(n);
    const e = q.get("error");
    if (e) setMsg(e);
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    setInfo(false);
    const supabase = createClient();
    const { data, error } =
      mode === "in"
        ? await supabase.auth.signInWithPassword({ email, password })
        : await supabase.auth.signUp({ email, password, options: { emailRedirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}` } });
    setBusy(false);
    if (error) return setMsg(error.message);
    if (!data.session) { setInfo(true); return setMsg("Check your email to confirm your account, then sign in."); }
    router.replace(next);
    router.refresh();
  }

  return (
    <div className="auth-wrap">
      <form className="card auth-card" onSubmit={submit}>
        <div className="logo">
          <BrandMark size={34} />
          <span className="logo-word">acezilla</span>
        </div>
        <h1 className="page" style={{ fontSize: 26 }}>{mode === "in" ? "Welcome back" : "Create your workspace"}</h1>
        <SignInButton mode="modal" forceRedirectUrl={`/auth/clerk?next=${encodeURIComponent(next)}`} signUpForceRedirectUrl={`/auth/clerk?next=${encodeURIComponent(next)}`}>
          <button type="button" className="btn" style={{ background: "var(--surface)", color: "var(--ink)", border: "1px solid var(--line2)" }}>Continue with Google</button>
        </SignInButton>
        <div className="eyebrow" style={{ textAlign: "center" }}>or with email</div>
        <input className="field" type="email" required placeholder="Email" aria-label="Email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        <input className="field" type="password" required minLength={8} placeholder="Password (8+ characters)" aria-label="Password" autoComplete={mode === "in" ? "current-password" : "new-password"} value={password} onChange={(e) => setPassword(e.target.value)} />
        {msg && <div className="eyebrow" role={info ? "status" : "alert"} style={{ color: info ? "var(--pos)" : "var(--neg)" }}>{msg}</div>}
        {mode === "up" && <div className="sub" style={{ fontSize: 12 }}>By signing up you agree to the <Link href="/terms" className="link">Terms</Link> and the <Link href="/privacy" className="link">Privacy Policy</Link>.</div>}
        <button className="btn" disabled={busy}>{mode === "in" ? "Sign in" : "Sign up"}</button>
        {mode === "in" && <Link href="/forgot-password" className="link">Forgot password?</Link>}
        <button type="button" className="link" onClick={() => setMode(mode === "in" ? "up" : "in")}>
          {mode === "in" ? "New here? Create an account" : "Have an account? Sign in"}
        </button>
      </form>
    </div>
  );
}
