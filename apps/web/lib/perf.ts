import "server-only";

/** Logs a server read that took longer than `slowMs` (Vercel runtime logs, "[slow]"), so slow pages can be found from the logs. */
export async function timed<T>(name: string, work: Promise<T>, slowMs = 600): Promise<T> {
  const t = Date.now();
  try { return await work; } finally { const ms = Date.now() - t; if (ms >= slowMs) console.warn(`[slow] ${name} ${ms} ms`); }
}
