import "server-only";
import { cookies } from "next/headers";

export const FLASH_COOKIE = "az_flash";
export type Flash = { text: string; kind: "ok" | "error"; at: number };

/**
 * A short message after a button press, shown as a toast on the page you are on. Used instead of redirecting back to the
 * page with ?note= (a redirect rebuilds the page: it jumps to the top, closes what you opened and clears what you typed).
 * The server action just saves, calls revalidatePath and flash(); Next.js updates the page in place.
 */
export async function flash(text: string, kind: Flash["kind"] = "ok") {
  (await cookies()).set(FLASH_COOKIE, encodeURIComponent(JSON.stringify({ text: text.slice(0, 300), kind, at: Date.now() } satisfies Flash)), { path: "/", maxAge: 30, sameSite: "lax" });
}

export async function readFlash(): Promise<Flash | null> {
  const raw = (await cookies()).get(FLASH_COOKIE)?.value;
  if (!raw) return null;
  try { const f = JSON.parse(decodeURIComponent(raw)) as Flash; return typeof f?.text === "string" ? f : null; } catch { return null; }
}
