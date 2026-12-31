"use client";
import { useEffect } from "react";

/**
 * Scrolls to an element once, after a server action brought you back to the page. Used instead of a #hash in the redirect:
 * Next.js can leave the page blank after a server-action redirect to an address with a hash (the page showed only after a refresh).
 */
export function ScrollTo({ id }: { id: string }) {
  useEffect(() => {
    const el = document.getElementById(id);
    if (el) requestAnimationFrame(() => el.scrollIntoView({ behavior: "smooth", block: "start" }));
  }, [id]);
  return null;
}
