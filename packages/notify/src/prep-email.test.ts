import { test } from "node:test";
import assert from "node:assert/strict";
import { renderPrepEmail, type PrepEmailItem } from "./prep-email";

const item = (o: Partial<PrepEmailItem> = {}): PrepEmailItem => ({
  emoji: "🎄", subject: "Christmas", stepLabel: "Order stock", step: "order", date: "2027-01-04", daysLeft: 7,
  target: "2027-12-24", todo: "Order now.", ideas: ["Bundle <fan> + remote"], adLine: "Cool all summer",
  openUrl: "https://acezilla.pl/trends", googleUrl: "https://www.google.pl/search?q=x", source: "holiday", ...o,
});

test("digest groups markets, escapes text and carries both links", () => {
  const r = renderPrepEmail({
    kind: "digest", today: "2026-12-28", appUrl: "https://acezilla.pl", logoUrl: "https://acezilla.pl/icon.png", settingsUrl: "https://acezilla.pl/settings/workspace",
    sections: [{ flag: "🇵🇱", name: "Poland", items: [item()] }, { flag: "🇩🇪", name: "Germany", items: [item({ subject: "Muttertag", daysLeft: 20 })] }],
  });
  assert.match(r.subject, /🇵🇱 🇩🇪 This week's prep: 2 moments ahead · next: Christmas/);
  assert.ok(r.html.includes("Poland") && r.html.includes("Germany"));
  assert.ok(r.html.includes("&lt;fan&gt;") && !r.html.includes("<fan>"));
  assert.ok(r.html.includes("Google it") && r.html.includes("Open in acezilla"));
  assert.match(r.text, /› Bundle <fan> \+ remote/);
});

test("urgent subject names the step and skips empty markets", () => {
  const r = renderPrepEmail({
    kind: "urgent", today: "2026-12-29", appUrl: "a", logoUrl: "l", settingsUrl: "s",
    sections: [{ flag: "🇵🇱", name: "Poland", items: [item({ step: "ads", stepLabel: "Start ads", daysLeft: 2 })] }, { flag: "🇩🇪", name: "Germany", items: [] }],
  });
  assert.match(r.subject, /Act now: start ads for Christmas/);
  assert.ok(!r.html.includes("Germany"));
});
