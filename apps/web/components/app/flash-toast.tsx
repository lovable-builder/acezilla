"use client";
import { useEffect, useState } from "react";

/** Shows the last flash() message for a few seconds, then clears its cookie so it is not shown again. */
export function FlashToast({ flash }: { flash: { text: string; kind: "ok" | "error"; at: number } | null }) {
  const [shown, setShown] = useState(flash);
  useEffect(() => {
    if (!flash) return;
    setShown(flash);
    document.cookie = "az_flash=; path=/; max-age=0; samesite=lax";
    const t = setTimeout(() => setShown(null), flash.kind === "error" ? 9000 : 4000);
    return () => clearTimeout(t);
  }, [flash?.at]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!shown) return null;
  return (
    <div className={`az-toast ${shown.kind === "error" ? "az-toast-err" : ""}`} role={shown.kind === "error" ? "alert" : "status"} onClick={() => setShown(null)}>
      {shown.text}
    </div>
  );
}
