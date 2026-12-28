// The preparation alert email: dark acezilla brand, one section per market, each moment with a countdown,
// what to do now, AI ideas and links. Table layout with inline styles so it renders in Gmail, Outlook and Apple Mail.
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export interface PrepEmailItem {
  emoji: string; subject: string; stepLabel: string; step: string;
  date: string; daysLeft: number; target: string | null; todo: string;
  sells?: string; note?: string; ideas: string[]; adLine?: string;
  openUrl: string; googleUrl: string; source: "holiday" | "radar";
}
export interface PrepEmailSection { flag: string; name: string; items: PrepEmailItem[] }
export interface PrepEmailInput { kind: "digest" | "urgent"; today: string; sections: PrepEmailSection[]; appUrl: string; logoUrl: string; settingsUrl: string }

const C = { bg: "#0E0D12", card: "#18171D", card2: "#201F27", line: "rgba(255,255,255,0.09)", ink: "#F2F1F4", ink2: "#B6B3BE", ink3: "#827F8B", accent: "#8C70FF", accentInk: "#B7A6FF", warn: "#F2B35B", hot: "#FF7A7A", ok: "#4FC38A" };
const STEP_COLOR: Record<string, string> = { order: C.warn, content: C.accentInk, ads: C.hot, peak: C.ok, breakout: C.hot };
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const fmt = (d: string) => `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]}`;
const when = (n: number) => (n <= 0 ? "Today" : n === 1 ? "Tomorrow" : n < 7 ? `In ${n} days` : n < 14 ? "Next week" : `In ${Math.round(n / 7)} weeks`);

function item(i: PrepEmailItem): string {
  const color = STEP_COLOR[i.step] ?? C.accentInk;
  const urgent = i.daysLeft <= 7 && i.step !== "peak" && i.step !== "content";
  const hot = i.step === "breakout";
  const pill = hot ? "Taking off" : when(i.daysLeft);
  const target = i.target && i.target !== i.date ? ` · ${i.source === "radar" ? "peak" : "on"} ${fmt(i.target)}` : "";
  const ideas = i.ideas.length ? `<tr><td style="padding:10px 0 0"><div style="font:600 11px/1.4 -apple-system,Segoe UI,Roboto,sans-serif;letter-spacing:.08em;text-transform:uppercase;color:${C.ink3};margin-bottom:4px">Ideas</div>${i.ideas.map((x) => `<div style="font:400 14px/1.5 -apple-system,Segoe UI,Roboto,sans-serif;color:${C.ink};padding:2px 0 2px 14px;position:relative"><span style="color:${C.accent}">›</span>&nbsp;${esc(x)}</div>`).join("")}</td></tr>` : "";
  const ad = i.adLine ? `<tr><td style="padding:10px 0 0"><div style="border-left:3px solid ${C.accent};padding:6px 10px;background:${C.card2};border-radius:6px;font:italic 400 14px/1.5 Georgia,serif;color:${C.ink}">“${esc(i.adLine)}”<span style="font:normal 400 11px -apple-system,Segoe UI,Roboto,sans-serif;color:${C.ink3}">&nbsp;&nbsp;ad headline</span></div></td></tr>` : "";
  return `<tr><td style="padding:0 0 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.card};border:1px solid ${urgent ? color : C.line};border-radius:14px">
<tr><td style="padding:16px 18px">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
    <tr><td style="font:600 12px/1 -apple-system,Segoe UI,Roboto,sans-serif">
      <span style="display:inline-block;background:${color};color:#111015;border-radius:999px;padding:5px 10px;margin-right:6px">${esc(pill)}</span>
      <span style="display:inline-block;border:1px solid ${color};color:${color};border-radius:999px;padding:4px 10px">${esc(i.stepLabel)}</span>
    </td></tr>
    <tr><td style="padding:12px 0 2px;font:700 17px/1.35 -apple-system,Segoe UI,Roboto,sans-serif;color:${C.ink}">${esc(i.emoji)}&nbsp; ${esc(i.subject)}</td></tr>
    <tr><td style="font:500 12px/1.5 ui-monospace,Menlo,monospace;color:${C.ink3}">${hot ? `since ${fmt(i.date)}` : `${esc(i.stepLabel)} by ${fmt(i.date)}${target}`}</td></tr>
    <tr><td style="padding:8px 0 0;font:400 14px/1.55 -apple-system,Segoe UI,Roboto,sans-serif;color:${C.ink2}">${esc(i.todo)}${i.sells ? ` <span style="color:${C.ink3}">What sells: ${esc(i.sells)}.</span>` : ""}${i.note ? ` <span style="color:${C.ink3}">${esc(i.note)}</span>` : ""}</td></tr>
    ${ideas}${ad}
    <tr><td style="padding:14px 0 0">
      <a href="${esc(i.openUrl)}" style="display:inline-block;background:${C.accent};color:#fff;text-decoration:none;font:600 13px -apple-system,Segoe UI,Roboto,sans-serif;padding:9px 14px;border-radius:9px;margin-right:6px">Open in acezilla</a>
      <a href="${esc(i.googleUrl)}" style="display:inline-block;border:1px solid ${C.line};color:${C.ink};text-decoration:none;font:600 13px -apple-system,Segoe UI,Roboto,sans-serif;padding:8px 14px;border-radius:9px">Google it ↗</a>
    </td></tr>
  </table>
</td></tr></table></td></tr>`;
}

export function renderPrepEmail(o: PrepEmailInput) {
  const all = o.sections.flatMap((s) => s.items);
  const soonest = [...all].sort((a, b) => a.daysLeft - b.daysLeft)[0];
  const flags = o.sections.map((s) => s.flag).join(" ");
  const subject = o.kind === "digest"
    ? `${flags} This week's prep: ${all.length} moment${all.length === 1 ? "" : "s"} ahead${soonest ? ` · next: ${soonest.subject.split(" (")[0]}` : ""}`
    : `${flags} Act now: ${soonest ? `${soonest.stepLabel.toLowerCase()} for ${soonest.subject.split(" (")[0]}` : "preparation due"}${all.length > 1 ? ` (+${all.length - 1} more)` : ""}`;
  const title = o.kind === "digest" ? "Your prep for the weeks ahead" : "Something needs you this week";
  const lead = o.kind === "digest"
    ? "Shopping days and rising products for each market, with what to do and when. Sorted by what is due first."
    : "A deadline is close or a product is taking off. Here is what to do.";
  const sections = o.sections.filter((s) => s.items.length).map((s) => `
<tr><td style="padding:22px 0 10px;font:700 15px/1 -apple-system,Segoe UI,Roboto,sans-serif;color:${C.ink}">${esc(s.flag)}&nbsp; ${esc(s.name)} <span style="color:${C.ink3};font-weight:500">· ${s.items.length}</span></td></tr>
${s.items.map(item).join("")}`).join("");
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="dark light"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:${C.bg}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.bg}"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%">
  <tr><td style="background:${C.card};background-image:radial-gradient(circle at 20% 0%,rgba(140,112,255,.45),rgba(140,112,255,0) 60%);border:1px solid ${C.line};border-radius:18px;padding:22px 22px 20px">
    <table role="presentation" cellpadding="0" cellspacing="0"><tr>
      <td><img src="${esc(o.logoUrl)}" width="40" height="40" alt="acezilla" style="display:block;border-radius:10px"></td>
      <td style="padding-left:12px"><div style="font:700 18px/1.1 -apple-system,Segoe UI,Roboto,sans-serif;color:${C.ink};letter-spacing:-.02em">acezilla</div><div style="font:600 10px/1.6 ui-monospace,Menlo,monospace;letter-spacing:.12em;text-transform:uppercase;color:${C.accentInk}">Prep alerts · ${fmt(o.today)}</div></td>
    </tr></table>
    <div style="font:700 24px/1.25 -apple-system,Segoe UI,Roboto,sans-serif;color:${C.ink};letter-spacing:-.02em;padding-top:18px">${esc(title)}</div>
    <div style="font:400 14px/1.55 -apple-system,Segoe UI,Roboto,sans-serif;color:${C.ink2};padding-top:6px">${esc(lead)}</div>
  </td></tr>
  <tr><td><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${sections}</table></td></tr>
  <tr><td style="padding:14px 6px 0;font:400 12px/1.6 -apple-system,Segoe UI,Roboto,sans-serif;color:${C.ink3}">
    Suggestions only: acezilla never changes your ads or shops. Dates come from each market's shopping calendar and the trend radar's forecasts.
    You get the digest on Mondays and an email when something is due within a week. <a href="${esc(o.settingsUrl)}" style="color:${C.accentInk}">Change alerts</a> · <a href="${esc(o.appUrl)}" style="color:${C.accentInk}">Open acezilla</a>
  </td></tr>
</table></td></tr></table></body></html>`;
  const text = [
    `${title} (${fmt(o.today)})`, lead, "",
    ...o.sections.filter((s) => s.items.length).flatMap((s) => [`${s.flag} ${s.name}`, ...s.items.flatMap((i) => [
      `- ${i.step === "breakout" ? "Taking off" : when(i.daysLeft)}: ${i.stepLabel} — ${i.subject} (${i.step === "breakout" ? "since" : "by"} ${fmt(i.date)}${i.target && i.target !== i.date ? `, ${i.source === "radar" ? "peak" : "on"} ${fmt(i.target)}` : ""})`,
      `  ${i.todo}`, ...i.ideas.map((x) => `  › ${x}`), ...(i.adLine ? [`  Ad: "${i.adLine}"`] : []), `  ${i.openUrl}`,
    ]), ""]),
    `Change alerts: ${o.settingsUrl}`,
  ].join("\n");
  return { subject, html, text };
}
