# acezilla design audit and remap to Trend Intelligence

Date: 2026-12-24. Read-only audit. Nothing in the product was edited, deployed or committed. This is the only file created.

Method: code lens on `apps/web` (all 30 `page.tsx` files, shell, nav, `globals.css`, glossary, feature content, step flow) plus a live lens. The browser was already signed in to https://acezilla.vercel.app (workspace RIMFYA), so I opened every nav page and read its text. I pressed no write, sync, connect, delete, approve or AI button. No tokens or customer data are printed here.

Source of truth for the new product: `docs/TREND_INTELLIGENCE.md`, with the owner's updates: no TikTok Shop; signals come from TikTok (Marketing API), Meta (Ad Library) and Google (Ads Keyword Planner); sales tracking is WooCommerce and Allegro only; a human approves every budget change.

---

## A. Verdict

The owner is right. The app is a pile of correct maths with no spine. Four roots:

1. **Information architecture.** The product answers "did my ads pay for themselves?" on 13 signed-in pages, behind 6 sidebar entries, 10 tabs and up to 5 step pills per page. Nothing in it answers "what will sell next, and where do I put budget?". `nav.ts:9-19`.
2. **Visual system.** The README says "no shadows, 14 type sizes max, tokens only". The code has a five-layer 3D shadow on every card, 14 font sizes, 13 corner radii, 1,167 inline `style={{}}` blocks and 9 button styles. `globals.css:223-239`.
3. **Copy.** Every page explains itself, and the same ideas (suggest-only, platforms over-count, store ROAS) are re-explained on 25+ screens. Jargon (ROAS, CPA, ACoS, UTM, Monte Carlo, GEO, AEO, flights) sits on primary screens. `lib/glossary.ts` has 78 entries because the screens need 78 footnotes.
4. **Interaction.** Three stacked navigation rows that look the same (sidebar, tab pills, step pills). Two different numbers for the same label on one page. Settings (margin, average order, budget) are stored in one place and shown wrong in another.

The three biggest problems:

- **P1. The product has no loop on screen.** No Trends, no Decisions, no hit rate. The tables `categories`, `trend_signals`, `trend_scores`, `budget_recommendations`, `sales_actuals`, `prediction_accuracy` do not exist in `packages/db/migrations/0001-0025`. The `suggestion`, `approval` and `audit_log` tables exist (`0001_init.sql:37-39`) but no code reads or writes them, even though the Terms promise an approval audit log (`app/terms/page.tsx`, "recorded in an audit log").
- **P2. Redundancy.** Same figure, three places. Margin lives in Strategy map, is shown on the Dashboard, and is re-derived on Planner and Attribution. Platform ROAS vs store ROAS appears on Dashboard, Attribution, Planner and Strategy map. Connection status appears on Dashboard "Sources", Connections "Data health", the sidebar footer and the per-platform pages.
- **P3. The numbers contradict each other on screen.** Live, on `/dashboard` (30 days): headline "You spent PLN 419.01", but "Where the money goes" and "Ad performance" say PLN 306.23. The gauge says Store ROAS 2.94x (PLN 1,234 recorded), the headline and Store sales say 4.03x (PLN 1,688). The page never says why. A buyer cannot trust a screen that disagrees with itself.

---

## B. Page-by-page audit

Counts: 30 `page.tsx` files. Signed-in `(app)`: 13 real top-level pages, 8 connection sub-pages, 2 redirect stubs (`creative`, `rules`). Public: landing, login, forgot, reset, privacy, terms, data-deletion.
Sidebar: 6 entries in 4 group labels (`nav.ts:9-17`). Tabs: 10 (2+4+2+2). Distinct pages reachable from nav: 12.

Verdict key: Keep / Redesign / Merge / Hide / Delete. "Hide" means remove from nav and redirect, keep code until the new screens ship.

| Page (route, file) | Question it answers | Who needs it in the trend loop | Problems | Verdict |
|---|---|---|---|---|
| **Command center** `/dashboard` `app/(app)/dashboard/page.tsx` (527 lines, 116 inline styles) | "Did my ads pay for themselves this period?" | Nobody as is. Parts feed Decisions and Sales. | Three layouts in one file (store-only, empty, full). 11 sections with inconsistent badges `··`, `A`, `B`, `C`, `01`-`04` (lines 31, 95, 140, 446). Headline is a 2-sentence sentence that changes shape (lines 349-358). Live: spend 419.01 vs 306.23; ROAS 2.94x vs 4.03x. Weekly summary button spends AI credits, last written "60D AGO". Insights, anomalies, products, marketing sources, by-platform, campaigns all on one scroll. Jargon: "Blended ROAS", "CPA". | **Redesign** as Home. Reuse only: sources chip, platform vs modeled ROAS pair, store revenue. Delete the rest. |
| **Copilot** `/copilot` `components/copilot/chat.tsx` | "Ask anything about my numbers" | None. Chat does not make a decision. | Hero orb animates forever (`globals.css:245`), starter cards, own pill style (`.cp-seg`), own shadows. Duplicates the weekly summary. AI credit spend. | **Hide** (earlier audit). Delete later. |
| **Strategy map** `/strategy` `components/strategy/strategy-map.tsx` (411 lines, 101 inline styles) | "What is my margin and what should I build per channel?" | Margin only. | Game layer (score 41, "Optimizer", streak, badges) is a second product. 5 steps inside a 4-tab group. Live conflict: page says saved margin 20% and average order 50, but the same page says "Your own figures leave 2% of each sale... the slider starts at 5%"; Dashboard shows average order PLN 105.51. Dashboard and Planner quote this saved margin as fact ("the margin you saved in the Strategy map"). | **Hide.** Move margin and cushion to Setup > Money, once. |
| **Budget planner** `/planner` | "Where does an extra PLN earn most?" | Decisions needs the idea, not this page. | Live: one TikTok row with PLN 0.00 and "Not enough weeks yet". Page title "Planner & forecast" in eyebrow but forecast is another tab. Flights (plan/flight tables) is a calendar nobody asked for. `budget_allocation` table is never written. | **Hide.** Keep `lib` maths for Decisions later. |
| **Profit forecaster** `/forecaster` `components/forecaster/forecaster.tsx` (404 lines) | "Will this campaign make money?" | None. | 20+ glossary terms. Monte Carlo explained on screen. Own fee model. Loads slowly ("Loading your numbers…" first). | **Hide** (earlier audit). |
| **Campaign builder** `/builder` | "Draft a campaign for Meta/TikTok/Google" | None in this loop. We recommend budget shifts, not campaign creation. | 5-step wizard with its own step system (`.bw-steps`) beside `StepFlow`. Ad previews with hard-coded colours `#fe2c55`, `#1d1b24`, `#3a2f6b`. AI credit spend. | **Hide** (earlier audit). |
| **Ads vs real sales** `/attribution` (331 lines, 103 inline styles) | "What did each platform claim vs what the store recorded?" | Decisions (per-platform ROAS pair) and Sales. | 4 steps, 7 sub-sections, 2 stores, price advisor, paid-vs-organic, GA4 panel. Heading badges `01`, `02`, `··`, `03`, `03` (duplicate "03", lines 157, 194). A disabled "TikTok Shop Soon" chip (line 151) after the owner dropped TikTok Shop. Platform revenue "not reported" for Allegro, TikTok. | **Merge.** Platform vs modeled ROAS goes to Decisions rows. Revenue by channel goes to Sales. Profit per offer, GA4, price advisor: hide. |
| **Products** `/products` (121 lines + `merchant-panel.tsx`) | "What do I list and what sold?" | Setup: product-to-category mapping is the one thing the loop needs. | Google Shopping panel (Merchant Center) is off-topic for trends. Sits as a tab of "Results" beside Attribution. | **Merge** into Setup > Categories (mapping table). Hide Merchant panel. |
| **Competitor ads** `/competitors` | "What do competitors keep running?" | Signal input (Meta Ad Library). | Manual: user pastes ads by hand (step 4 "Save an ad"). Live: 1 competitor, 1 ad. Ad Library import only works for Meta-approved accounts (ARCHITECTURE.md). | **Hide.** Reuse `fetchMetaLibraryAds` (`packages/connectors/src/meta.ts`) as a Radar signal. |
| **SEO** `/seo`, `/seo/[siteId]` | "Is my website findable?" | None. | Different product. 7 inline tables, `.seo-*` CSS block (`globals.css:146-172`). Search Console panel duplicates "search words" idea that Keyword Planner will own. | **Hide** (earlier audit). |
| **Connections** `/connections` + 8 sub-pages | "Are my accounts connected and healthy?" | Signals stage health. Core. | Live: "Ad platforms ✓ TikTok" while Meta and Google are connected but empty. Page has a "Data health" table, a 4-step flow, a "How it fits together" explainer and a banner, all saying the same thing. Local `Step` function (`connections/page.tsx:279`) shares its name with `StepFlow`'s `Step`. 8 sources listed, only 5 are in the new loop (TikTok, Meta, Google Ads, WooCommerce, Allegro). GA4, Search Console, Merchant are not. | **Redesign** as Setup > Connections: 5 cards. |
| **Workspaces** `/workspace` (labelled "Settings" in nav) | "Name, currency, country, delete" | Setup. | Nav says "Settings", page says "Workspaces" and has no eyebrow. Two currency drop-downs of 23 options each rendered in the page text. Margin, VAT, categories are not here although they are settings. Delete danger zone sits in the same flow. | **Redesign** as Setup > Workspace. |
| **Creative**, **Rules** `/creative`, `/rules` | redirect to dashboard | none | Dead stubs. `lib/feature-content.ts` still holds 6 "coming soon" carousels (85 lines) selling Rules & approvals, which do not exist. | **Delete** stubs and copy. |
| **Landing** `/` `app/(marketing)/page.tsx` | "What is acezilla?" | n/a | Sells the old product: "see if your ads really pay for themselves", 9 feature tiles for pages that will be hidden. | **Redesign** copy (see H). |
| **Privacy / Terms** | legal | n/a | Describe Shopify, SEO audits, AI features, competitor notes, Strategy map data. Terms say approvals are "recorded in an audit log" (not built). | **Edit** copy (see H). |

Evidence of density: the three largest pages hold 116, 103 and 101 inline style blocks. Total 1,167 across `app` and `components`.

---

## C. Redundancy map

| What repeats | Where it is today | The single owner |
|---|---|---|
| Margin, cushion, average order, monthly budget | Strategy map form (`strategy-map.tsx`), `strategy_plan` table, quoted on Dashboard (line 359-363), Planner footnote, Attribution price advisor, Forecaster inputs | **Setup > Money**. One row in `strategy_plan` (keep the table, rename later). Everything else reads it. |
| Platform ROAS next to modeled ROAS | Dashboard gauge, Dashboard campaigns table, Attribution channel table, Planner table, Strategy map watch panel | **Decisions** (per platform row) and **Sales** (per channel). Nowhere else. |
| Store revenue and orders | Dashboard "Store sales", Dashboard "Where orders were placed", Attribution step 1 and 2, Products table | **Sales > Actuals**. |
| Connection health | Dashboard "Sources" chip row, Connections "Data health" table, sidebar footer "Synced Allegro", `getSyncLabel`, each `/connections/<platform>` page | **Setup > Connections** owns detail. The loop indicator owns the one-word status everywhere else. |
| Suggest-only statement | Topbar badge (`shell.tsx:324`), Dashboard, Strategy, Planner, Forecaster, Builder, Connections, Competitors, Attribution actions, landing (5x), Terms (2x), Privacy, OG image. 25 files match. | **Topbar badge + the Decisions screen.** One sentence on the Approve button. Remove from all other pages. |
| "Platforms over-count, store is honest" explainer | Dashboard subtitle, glossary (Revenue, Platform ROAS, Store ROAS, Over-claim, Modeled ROAS), Connections "How it fits together", Attribution footnote, Planner footnote, landing | **One glossary tooltip on the "Modeled ROAS" column header.** |
| Step pills | StepFlow on Strategy (5), Planner (2), Competitors (4), Attribution (4), Connections (4); own wizard on Builder (5) | **None.** New screens use tabs only. Delete `StepFlow` after the hide step. |
| Tab pills that look like step pills | `shell.tsx:336` inline pills, `.bw-step` pills (`globals.css:273`) | **One tab style** (underline tabs, see G). |
| AI summary | Dashboard weekly summary, Copilot "Recap my month", Planner/Strategy sentences | **Delete.** Decisions carries a one-line rationale per row, generated from numbers, no AI spend. |
| Period selector | Dashboard `PeriodBar`, Attribution, Products (3 copies, plus `az_view` cookie) | **Weeks only.** The loop is weekly. One week picker in the topbar. |
| Workspace switch/create/delete | Sidebar switcher, `/workspace` page | Switcher in sidebar header stays; create and delete live in Setup > Workspace. |
| Page-level "Open the command center" / "Manage connections" cross-links | Dashboard, Connections, feature-page "meanwhile" card | **Delete.** The loop indicator is the cross-link. |

---

## D. Design system audit

### Tokens
- **README tokens are all present** in `globals.css:3-18` and match the README table value for value. Good. This is not the problem.
- **Off-palette:** `#fff` x25 in `globals.css` (white on accent), `#17161B` x6, `#3a2f6b` and `#1d1b24` (phone preview purple), `#fe2c55` (TikTok red, `globals.css:367`), `rgb(0 0 0 / .62)` overlays, `rgb(255 80 80 / .28)` safe-zone stripes. `landing.css` re-declares the dark palette as ~30 raw hex values (`#F2F1F4`, `#B6B3BE`, `#8C70FF`, `#111015`) instead of using variables. `layout.tsx:11-12` and `theme-toggle.tsx:7` duplicate bg hex for the browser theme colour. `brand/logo.tsx:9` uses brand hex per logo (acceptable for logos).
- **Shadows:** README says "Shadows: none, apart from the segmented-control thumb." `--lift` and `--lift-hover` are five-layer shadows plus a `--sheen` gradient (`globals.css:223-239`), applied to `.card`, `.kpi`, `.gadget`, `.raise3d`, `.bw-pick`, `.cp-bubble`, `.cp-hero`, `.cp-input`, `.ap`, `.bw-asset`, `.bw-card`. A purple-tinted hover shadow (`--lift-hover`) is also defined. Live screenshot of `/attribution` shows the table card floating. The `.kpi::after` accent gradient bar is not in the README either. **Verdict: this is the clearest README violation. Remove it.**
- **Motion:** README says "none required, subtle 150-200ms". The code has an infinite orb animation (`.cp-orb`), `.pulse` infinite, count-ups, 0.55s carousel slides, 0.9s `grow`. All honour reduced motion, which is good, but they add noise.

### Type scale
README scale: 52 / 40 / 34 / 26 / 18 / 15 / 14 / 13 / 12 / 11 / 10.
Inline `fontSize` literals found: 12 (131x), 13 (117x), 14 (20x), 22 (17x), 11 (11x), 26 (7x), 24 (3x), 30 (2x), 20 (2x), 16 (2x), 44, 78, 15, 10. That is 14 distinct sizes; 28 uses are **off-scale** (22, 24, 30, 20, 16, 44, 78). 12 and 13 are 248 of 330 uses: two near-identical body sizes.

### Spacing and radius
README radii: 999 / 14 / 12 / 10 / 8 / 2-3. Inline `borderRadius` found: 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 14, 20, 999 = 13 distinct values. Off-README: 4 (9x), 5 (3x), 6 (6x), 7 (2x), 11, 20 = 22 uses.
Spacing is set per element in inline styles (gap 8/10/12/14/16/18...), so no two pages share a rhythm.

### Components (what exists, what to merge)
| Thing | Count today | Where | Kit target |
|---|---|---|---|
| Card | `<Card>` (29 imports), `className="card"` (4), `.gadget` (3), `.raise3d` (5), `.kpi` (22), `.cp-bubble`, `.seo-ring`, `.seo-site`, `.conn`, inline bordered divs (e.g. `dashboard/page.tsx:288`) | many | **1 Card** (no shadow) + **1 Stat** (label, figure, delta) |
| Button | `Button` (4 variants x 2 sizes, 30 imports), `.btn` (6), `.link` (12), `.cp-send`, `.fc-arrow`, `.theme-toggle`, `.menu-btn`, `.bw-drop` | many | **1 Button**: primary, secondary, ghost; plus text link |
| Chip / badge / pill | `.badge`, `.seo-chip` (4 tones), `.bw-need`, `.nav-soon`, `.fc-soon`, `.term`, `.cp-seg`, shell tab pills, `.bw-step` | many | **1 Badge** (neutral, pos, warn, neg) |
| Tabs | shell inline pills (`shell.tsx:336`), `StepFlow` pills, `.cp-seg`, store switcher chips (`attribution/page.tsx:151`) | 4 | **1 Tabs** (underline) |
| Table | `table.t` (36 uses) plus 4 SEO variants with fixed widths (`seo-table-pages` min-width 920) | | **1 Table** with sticky header, right-aligned tabular figures |
| Step flow | `StepFlow`, `.bw-steps`, Connections local `Step`/`Section` | 3 | **Delete** |
| Gauge / donut / bars / sparkline | `components/dash/gadgets.tsx`, `bars.tsx`, `charts.tsx`, `score-ring.tsx`, `.bw-meter`, `.fc-bar` | 6 | **3 charts**: Sparkline, Direction arrow, Confidence meter (see G) |
| Empty / loading / error | `loading.tsx` (generic), `error.tsx`, per-page ad hoc text | | **1 State** component with 3 modes |
| Section heading | `.h2` plus mono number badge (`··`, `A`, `01`, `1`) | 8 variants | Plain H2, no number badge |

### Accessibility basics
- **Contrast, light mode** (computed from the README hex values, WCAG ratio): `--ink3` #86838F on `--bg` = **3.41:1**, on `--surface` = **3.71:1**, on `--surface2` = **3.17:1**. Fails AA 4.5:1. It is used for every eyebrow (11px mono caps), nav group label (10px) and table header. White text on `--accent` #7C5CFF = **4.35:1** (fails for small text: `.cp-send`, `.bw-step` dot, `.ap-avatar`). `--ink2` 6.92:1 and `--accent-ink` on `--accent-soft` 5.48:1 pass.
- **Contrast, dark mode:** `--ink3` #827F8B on `--bg` 4.83:1 and on `--surface` 4.54:1 pass narrowly. White on dark `--accent` #8C70FF = **3.57:1** fails.
- **Focus:** only 3 `focus` rules in `globals.css`. `Button` has a focus outline; `.nav-item`, `.link`, `.bw-step`, `.cp-seg button`, `.theme-toggle` have none. `.term` sets `outline: none` (`globals.css:198`) and relies on a dotted border. Not verified with a real keyboard walk (see I).
- **Labels:** `StepFlow` uses proper `role=tablist/tab/tabpanel` and arrow keys (good). Tabs in the shell are plain links in a `nav` with `aria-current` (good). Tooltips (`Term`) are `role=button` with `aria-expanded` and also open on hover, so they do work by keyboard (good), but they hide meaning that should be visible text.
- **Colour only:** status text relies on `--pos` / `--neg` / `--warn` colour (e.g. dashboard lines 361-363). Add words or arrows (the new direction arrow in G does this).
- **Mobile:** breakpoints at 900, 820, 640, 480 exist; sidebar becomes a drawer. Tables use `overflow-x: auto` with `min-width` (SEO up to 920px). The browser window could not be shrunk during the live pass, so mobile is code-only.
- **Language:** `<html lang="en">` while the business is Polish and parts of the data are Polish product names. Fine for now; flag if the UI will be Polish.

### The small kit to keep (everything else deleted)
Tokens (README, one change in G), `Card`, `Stat`, `Button`, `Badge`, `Tabs`, `Table`, `State` (empty/loading/error), `Term` (tooltip, 12 entries instead of 78), `Sparkline`, `DirectionArrow`, `ConfidenceMeter`, `LoopBar`. Thirteen parts. Everything is styled with classes, not inline `style`.

---

## E. THE REMAP

### The loop (what the UI mirrors)

```
 Signals ──► Radar ──► Decisions ──► Sales ──┐
   ▲                                          │
   └────────── hit rate: predicted vs actual ◄┘
```

### Sidebar: 5 entries, plain names

| # | Entry | Loop stage | One-line job |
|---|---|---|---|
| 1 | **Home** | all | "What do I do this week?" |
| 2 | **Trends** | Radar | "What is about to sell?" |
| 3 | **Decisions** | Decisions | "Where should budget move? Approve or reject." |
| 4 | **Sales** | Sales + feedback | "What actually sold, and was the call right?" |
| 5 | **Setup** | Signals | "Connections, categories, money." |

Theme toggle, workspace switcher, sync dots and sign-out move into one account menu (avatar, top right). The sidebar footer sync line is deleted; the loop bar replaces it. The group labels (Overview, Plan, Analyze, Setup) are deleted: 5 items need no groups.

### Tabs (rule: max 2 tabs per entry, except Setup which has 4; no step pills anywhere)

| Entry | Tabs |
|---|---|
| Home | none |
| Trends | none. List, then a drill-in page `/trends/[category]` with sections instead of tabs. |
| Decisions | **Drafts** (waiting for you) , **History** (approved, rejected, applied) |
| Sales | **By category** (actuals), **Hit rate** (predicted vs actual) |
| Setup | **Connections**, **Categories**, **Money**, **Workspace** |

This cuts nav from 6 entries + 10 tabs + 5 step flows to 5 entries + 8 tabs + 0 step flows.

### Home screen

Answers one question: "What is this week's decision, and is the loop healthy?"
1. Loop bar (persistent, also on every page).
2. **This week's decision** card: the single highest-impact draft ("Shift 20% of Meta to TikTok for Ceiling fans"), the reason in one sentence, Approve and Reject buttons.
3. **Loop health:** four small cards (Signals, Radar, Decisions, Sales) each with one status word and one figure.
4. **Last week's calls:** 4 category rows, trend score, direction, "Called right / Called wrong / Too early".
5. Hit rate, all time, one number with weeks counted.

### Justification of each choice
- **5 entries because the loop has 4 stages plus setup.** Anything else (Plan, Research, Results) names a job from the old product.
- **Names are verbs for the owner's questions, not features.** "Decisions" is what the brief calls the stage. "Setup" replaces "Connections + Settings" (two entries with 8 pages behind them).
- **No step pills.** The steps existed because each page held 4-7 sections. New pages hold one question.
- **Signals has no sidebar entry.** Signals are inputs, not a place the owner works. Their health is a node in the loop bar and details live in Setup. The owner will visit Setup rarely; showing a 6th entry for it adds noise.
- **Approve is final inside acezilla, but the app never writes to an ad platform** (CLAUDE.md, ARCHITECTURE.md rule 2). So a draft has four states: Draft, Approved, Applied (owner ticks "I changed it in the platform"), Rejected (with a reason). "Applied" is the missing link that lets Sales attribute outcomes to a decision. Writing `approval` and `audit_log` rows (tables exist) on Approve/Reject makes the Terms sentence true.

### Where every existing page's useful content goes

| Existing | Goes to | What moves | What is dropped |
|---|---|---|---|
| Dashboard | Home, Decisions, Sales | Platform ROAS and modeled ROAS pair (Decisions rows). Store revenue and orders (Sales). Sources chip (loop bar). | Weekly summary, Insights, Anomalies, Products block, Campaigns table, Marketing sources, By platform, gauge, donut, since-last-visit. |
| Copilot | nowhere | | Hide, then delete chat, glossary entries, `ai_summary` use. |
| Strategy map | Setup > Money | Margin, cushion, break-even ROAS (the maths in `packages/models/src/strategy.ts`). Decisions uses break-even as a guard: do not recommend more spend where store ROAS is below break-even. | Game score, streak, badges, playbook, mission, map. |
| Planner | Decisions (later) | Response-curve idea, 50% max shift rule ("No platform moves more than 50%") as the cap on suggested_shift_pct. | Flights, calendar, weekly budget input. |
| Forecaster | nowhere | | Hide. |
| Builder | nowhere | | Hide. |
| Attribution | Sales, Decisions | Channel table (spend, platform ROAS, store revenue, modeled ROAS, over-claim). | Where sales come from, website visits (GA4), profit per offer, price advisor, paid vs organic. Keep code for a later "profit per category" column. |
| Products | Setup > Categories | Store product list for mapping a product to one of 4 niches (`fan`, `gaming-light`, `tv-light`, `other-electronics`). | Google Shopping panel. |
| Competitors | Trends (signal) | Meta Ad Library import becomes the `meta_ad_library` signal, count and longevity of ads per advertiser per category. | Manual "save an ad" flow, messages step. |
| SEO | nowhere | | Hide. Search Console is not a trend source. |
| Connections | Setup > Connections | OAuth and account pickers for TikTok, Meta, Google Ads, WooCommerce, Allegro. Health states. | GA4, Search Console, Merchant cards (hidden, not deleted). "How it fits together", 4-step flow. |
| Workspace | Setup > Workspace | Name, currency, country, create, delete (danger zone at bottom). | |
| Creative, Rules | delete | | Stubs, `feature-content.ts`. |

### What the trend signals really are (decision, not a maybe)
The three owner-chosen inputs are different in kind. The UI must say which is which, or the score looks more certain than it is:

| Signal source | What it measures | Kind |
|---|---|---|
| Google Ads Keyword Planner | Search demand per keyword list per category | Market demand |
| Meta Ad Library | Count and age of competitor ads in the category | Market competition |
| TikTok Marketing API | Reads **our own** ad accounts (ARCHITECTURE.md): reach, clicks and cost for our ads per category | Own response |

TikTok data is "how our category ads perform", not "what the market is doing". Show it in the signal breakdown with the label "Your ads" so the owner never mistakes it for market trend. The brief's other inputs (Allegro rank, AliExpress/1688) are outside the owner's update and are not shown; add them as extra rows in the same breakdown later.

---

## F. Wireframe-level spec

Shared on every screen: topbar with the **Loop bar** (below), account menu, "Suggest-only" badge, week picker. Content width 1360 max, one column of cards, 24px gap (README).

### F0. Loop bar (persistent)

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ ① Signals ──► ② Radar ──► ③ Decisions ──► ④ Sales ──┐        Week 52 · Dec 21 │
│  ● 3 of 3 ok    ● Updated    ◉ 2 need you   ○ Waiting  │ ↺ Hit rate 62%        │
└────────────────────────────────────────────────────────────────────────────────┘
```
- Four nodes, each a link: Signals → Setup > Connections, Radar → Trends, Decisions → Decisions, Sales → Sales. The return arrow is a link to Sales > Hit rate and shows the all-time hit rate.
- One state per node, shown by icon **and** word: `● ok` (pos), `◉ needs you` (accent filled, count), `○ waiting` (grey), `▲ problem` (warn or neg with reason).
- "Needs you" rules: Signals = a connection needs reconnecting or data older than 3 days. Radar = never needs you (it is automatic) except "no data yet". Decisions = drafts waiting. Sales = a product with no category.
- Only one node can be the highlighted "next step". Priority: Signals problem, then Decisions waiting, then Sales gap.
- Mobile: collapses to one line "Next: Decisions (2) ▾" that opens the four states as a list.
- Data: reads `connection.status`, `trend_scores.week`, count of `budget_recommendations` where `approved_at is null`, count of unmapped products, `prediction_accuracy` hit mean.

### F1. Home

Purpose: show this week's decision and whether the loop is healthy. Primary action: **Approve** the top draft (or "Open Decisions" when more than one).
Data: `budget_recommendations` (top by |suggested_shift_pct| x confidence, this week), `trend_scores` (4 rows), `prediction_accuracy` (last week, all-time).

```
 Home · Week 52
 ┌ This week's decision ─────────────────────────────────────────────┐
 │ Move 20% of Meta budget to TikTok for Ceiling fans                │
 │ Why: demand is rising (+18%) and 3 new competitor ads this week.  │
 │ Platform ROAS 2.1x · Modeled ROAS 1.4x (break-even 5.0x)          │
 │ [Approve]  [Reject]                    2 more drafts → Decisions  │
 └───────────────────────────────────────────────────────────────────┘
 ┌ Signals ┐ ┌ Radar ┐ ┌ Decisions ┐ ┌ Sales ┐     (4 small cards, one word + one figure)
 ┌ Last week's calls ─────────────────────────────────────────────────┐
 │ Ceiling fans    ▲ Rising   Called right                            │
 │ Gaming lighting ▬ Flat     Too early                               │
 └───────────────────────────────────────────────────────────────────┘
```
- Empty (new workspace): single card "Connect your first source" with the loop bar showing Signals as the next step. No charts, no zeros.
- Radar has scores but no drafts: "No budget change needed this week." with the 4 category rows.
- Loading: skeleton of the three blocks. Error: one `State` card with Retry and a link to Setup > Connections.
- Mobile: cards stack in this order: decision, loop health (2x2), last week's calls.

### F2. Trends (list) and `/trends/[category]` (drill-in)

Purpose: show what is about to sell. Primary action: **open a category** (list); **Draft a budget idea** is not a button, Decisions is generated automatically.
Data: `categories`, `trend_scores` (composite_score, direction, confidence, week), `trend_signals` (source, normalized_score, raw_value).

```
 Trends · Week 52
 CATEGORY            TREND SCORE   DIRECTION   CONFIDENCE   LAST 8 WEEKS
 Ceiling fans + LED     74          ▲ Rising    ███░ High     ~~/‾‾
 Gaming lighting        51          ▬ Flat      ██░░ Medium   ‾‾‾‾
 TV & ambient (Rimfya)  38          ▼ Falling   █░░░ Low      ‾\__
 Other electronics      22          ▬ Flat      █░░░ Low      ____
```
Drill-in sections (no tabs): Score and direction with 26-week sparkline; **Signal breakdown** (one row per source: Search demand, Competitor ads, Your ads, each with normalized score, weekly change, freshness, and a "Market" or "Your ads" label); **Keywords** being tracked (read-only here, edited in Setup > Categories); **Drafts for this category** (link to Decisions); **Track record** (hit rate for this category).
- Empty: table with the four categories (seeded) and "No score yet. Needs: Google keyword list, Meta Ad Library access." Each missing item links to Setup.
- Partial data: score shown with Confidence "Low" and a line "Based on 1 of 3 sources".
- Loading: 4 skeleton rows. Error per source: row shows `▲ Meta Ad Library: failed 2 days ago` rather than hiding it.
- Mobile: list becomes 4 cards (name, score, arrow, confidence). Sparkline kept, breakdown stacks.

### F3. Decisions

Purpose: approve or reject draft budget shifts. Primary action: **Approve** (per row). Secondary: Reject with a reason.
Data: `budget_recommendations` (category_id, week, platform, suggested_shift_pct, rationale, approved_by, approved_at), `trend_scores` (rationale numbers), ad spend and ROAS from the existing ad tables, `approval` and `audit_log` (write on action).

```
 Decisions · Drafts (2)   History
 ┌ Ceiling fans ▲ Rising · confidence High ──────────────────────────┐
 │ Meta    −20%   PLN 400 → 320 /wk   Platform ROAS 2.1x  Modeled 1.4x│
 │ TikTok  +20%   PLN 200 → 240 /wk   Platform ROAS 3.0x  Modeled 2.2x│
 │ Why: search demand +18%, 3 new competitor ads, TikTok converts     │
 │      better. Capped at 20% a week.                                 │
 │ [Approve] [Reject…]   Approving does not change the ad platform.   │
 └────────────────────────────────────────────────────────────────────┘
```
- Row states: Draft, Approved (button changes to "Mark as applied"), Applied, Rejected. Applied rows show the date and enter Sales feedback.
- Break-even guard: if a platform's modeled ROAS is below break-even (Setup > Money), the row shows a warn badge "Below break-even" and the suggestion never recommends more spend there.
- History tab: table of past decisions with outcome (hit/miss from `prediction_accuracy`).
- Empty: "No drafts yet. Drafts appear after the first weekly trend score. Next: Radar." With the loop bar showing the Radar node.
- Loading: skeleton card. Error: `State` with retry. A failed approve write shows inline, row stays Draft.
- Mobile: each row stacks, buttons full width, rationale collapsed behind "Why".

### F4. Sales

Purpose: show what actually sold and whether the call was right. Primary action: **Map unmapped products** (only when needed), otherwise read-only.
Data: `sales_actuals` (category, week, channel allegro | woocommerce, revenue, units), `prediction_accuracy`.

Tab **By category**:
```
 Sales · Week 52         Allegro | WooCommerce | All
 CATEGORY      THIS WEEK   LAST WEEK   CHANGE   UNITS   ACTUAL DIRECTION
 Ceiling fans  PLN 0       PLN 0       —         0       —
 TV & ambient  PLN 640     PLN 410     ▲ +56%   7       ▲ Rising
 ⚠ 3 products have no category → Map them
```
Tab **Hit rate**:
```
 CATEGORY      PREDICTED   ACTUAL     HIT      8-WEEK HIT RATE
 TV & ambient  ▲ Rising    ▲ Rising   ✓        5 of 8
 Hit rate overall: 62% over 24 calls. Needs 8+ calls per category to be trusted.
```
- Empty: "No sales yet for this week. Connect WooCommerce or Allegro in Setup." Show last backfill date once data exists.
- Hit-rate empty: "The first result appears 1 week after the first trend score." Never show 0%.
- Error per channel: a badge on the channel filter ("Allegro: reconnect").
- Mobile: tables become stacked rows with the figure on the right.

### F5. Setup

Purpose: keep the loop's inputs healthy. Primary action: the first failing item's fix (Reconnect / Map).
Tabs:
- **Connections:** 5 cards (TikTok Ads, Meta, Google Ads, WooCommerce, Allegro). Each: status word, last data, account chosen, one button (Connect / Reconnect / Choose account). No "Sync now" visible by default; it sits in a "…" menu. Data: `connection`.
- **Categories:** the 4 categories (`categories`), per category a keyword list (for Keyword Planner), competitor Meta pages to watch, and the product mapping table (store_product -> category). Empty: shows the 4 seeded categories with "0 keywords".
- **Money:** margin, cushion, VAT, average order (computed from orders, editable), with a live "Break-even ROAS" result. One form, saved once. Replaces Strategy map step 1.
- **Workspace:** name, currency, country, workspace create, and a collapsed "Danger zone" with delete.
- Empty / loading / error: `State` component. Mobile: tabs scroll horizontally; cards stack.

---

## G. Visual direction

**Keep the README tokens**, with one proven fix and two removals:
1. **Change light-mode `--ink3` from #86838F to #6B6874.** Contrast on `--bg` goes 3.41 to 4.99, on `--surface2` 3.17 to 4.65. This is the only token change; it fixes every eyebrow and table header at once. Dark `--ink3` stays.
2. **Filled buttons:** light mode white text on `--accent-ink` #5A3BEB (6.44:1) instead of on `--accent` (4.35:1). Dark mode `--bg` text on `--accent` (5.3:1) instead of white (3.57:1).
3. **Remove `--lift`, `--lift-hover`, `--sheen`, `.kpi::after`.** README: no shadows. Use 1px `--line` borders.

**Type scale (tighter):** 34 page title, 26 hero figure, 18 section heading, 14 body (base), 12 meta and table, 11 mono eyebrow. Six sizes. Retire 52/40/15/13/10 from app screens (52 stays for landing hero only; 13 collapses into 12 or 14). Weights 400, 600 only in the app. Letter-spacing rule from README kept.

**Density rules:** one question per page; max 3 cards above the fold on desktop; table rows 40px; one 24px gap between cards, 16px inside; card radius 14, inputs 10, buttons 8, pills 999 (no other radii); no inline `style` in new screens, only classes.

**One chart language** (three marks, nothing else):
- **Trend sparkline:** 1.5px line in `--ink2`, last point a dot in `--accent`; area none; 26 weeks; no axis, a tooltip on hover/focus.
- **Direction arrow:** `▲ Rising` in `--pos`, `▼ Falling` in `--neg`, `▬ Flat` in `--ink3`. Always icon plus word (not colour alone).
- **Confidence meter:** 4 small segments filled 1-4, words Low / Medium / High beside it. Colour `--accent`, empty segments `--line2`.
- The platform colours `--tt`, `--me`, `--go` are used only as 7px dots next to platform names.

**Figures:** `tabular-nums` is already set on `body` (`globals.css:23`); keep, and right-align every numeric table column (`table.t td` already does).

**Platform ROAS next to modeled ROAS (CLAUDE.md rule):** always a pair in the same row, same size, platform muted and modeled bold, in two adjacent columns headed "Platform ROAS" and "Modeled ROAS", with the break-even value in the row footer. If platform ROAS is not reported (Allegro Ads, TikTok without sales), print `not reported`, never `0.00x`. Today `0.00x` appears for platforms that do not report (dashboard live: "blended ROAS is 0.00x").

**Tone of voice:** short sentences, second person, no marketing words. A decision sentence follows "Move X% of A to B for C because D." Words to use: trend, budget, approve, sold, called right. Words to remove from primary screens: ROAS (say "return" with the figure, tooltip gives the term), CPA, ACoS, attribution, over-claim, UTM, Monte Carlo, flights, GEO, AEO, modeled (say "confirmed by orders"), cushion.

**Glossary approach:** shrink `lib/glossary.ts` from 78 to about 12 entries (Trend score, Direction, Confidence, Hit rate, Platform ROAS, Modeled ROAS, Break-even ROAS, Margin, Signal, Draft, Applied, Keyword list). Rule: a term on a primary screen gets a visible one-line caption the first time; the tooltip is only an extra. No term needs a paragraph.

---

## H. Migration plan

Order is fixed: hide first, then nav, then each screen. Sizes: S (under a day), M (1-3 days), L (3+ days). Each step is shippable on its own. Per memory, deploy finished steps from the repo root; this audit did not deploy.

| # | Step | Size | Delete / change | Done-check |
|---|---|---|---|---|
| 1 | **Hide six pages**: Strategy map, Forecaster, Builder, Competitors, SEO, Copilot. Replace each `page.tsx` with `redirect("/dashboard")` (same as `creative`, `rules` today). Remove their tabs and API v1 links the iOS app uses only after checking `apps/ios`. | S | Nothing deleted yet. | Visiting each URL lands on Dashboard; nav has no link to them; `npm run build` passes. |
| 2 | **Delete dead stubs**: `creative`, `rules` pages, `lib/feature-content.ts`, `components/app/feature-page.tsx`, `feature-carousel.tsx`, `.fc-*` CSS. | S | The stubs, the carousel components and about 40 lines of `.fc-*` CSS. | grep finds no import of `FEATURES`; build green. |
| 3 | **Fix the two README violations in CSS**: remove `--lift`/`--sheen`/`.kpi::after`; change light `--ink3`; filled-button colours. | S | `globals.css:223-239` and the `.card/.kpi/.gadget/.raise3d` shadow rule. | No `box-shadow` on cards in a screenshot; contrast of eyebrow >= 4.5:1 (re-run the ratio). |
| 4 | **New migration** (do not run in this audit): create `categories`, `trend_signals`, `trend_scores`, `budget_recommendations`, `sales_actuals`, `prediction_accuracy` with `workspace_id` and RLS (`private.is_member`); drop `rule`, `rule_run`, `budget_allocation`; keep `approval`, `audit_log`, `suggestion`. Update ARCHITECTURE.md. | M | 3 dead tables. | `list_tables` shows 6 new tables; RLS test per table; ARCHITECTURE.md updated. |
| 5 | **New shell and nav**: 5 entries, Tabs component, account menu, no group labels, loop bar (static first, reads real status in step 7+). Replace `nav.ts`, `shell.tsx`. Set `middleware.ts` allowlist as needed. | M | `StepFlow` stays until step 12. | Sidebar shows Home, Trends, Decisions, Sales, Setup only; keyboard Tab reaches every item with a visible focus ring. |
| 6 | **Setup** (Connections, Categories, Money, Workspace): move existing connection cards (keep 5), margin form from Strategy map, workspace form, product mapping table. Hide GA4, Search Console, Merchant cards. | L | Dashboard "Sources" chips, Connections explainer, `/workspace` standalone page. | Margin has one input location; Dashboard, Decisions read it; a product can be mapped to a category and the choice persists. |
| 7 | **Sales** (By category, Hit rate shell): backfill `sales_actuals` from `order` / `order_line` + the product mapping (Phase 1 in the brief). | L | Attribution steps 2-4, Products table. | Weekly revenue per category matches the sum of orders in SQL for one week (spot check). |
| 8 | **Trends** list and drill-in with the three signal sources behind one interface: Keyword Planner, Meta Ad Library (reuse `fetchMetaLibraryAds`), TikTok own-ads. | L | Competitors page code (after reuse). | Four categories show score, direction, confidence with at least one live source; each missing source is named. |
| 9 | **Decisions** (Drafts, History): generate `budget_recommendations` from `trend_scores`; Approve writes `approval` + `audit_log`; Mark applied; break-even guard; 20% weekly cap. | L | Planner maths reused, page deleted. | An approve produces an `approval` row and an `audit_log` row; no call to any ad platform write endpoint exists (grep). |
| 10 | **Home**: decision card, loop health, last week's calls. Wire the loop bar to real status. | M | Old dashboard page, `period-bar`, gadgets, weekly summary action, insights. | Home loads in one screen at 1440x900 with and without data; loop bar states match Setup. |
| 11 | **Prediction accuracy job**: weekly join `trend_scores` x `sales_actuals` into `prediction_accuracy`; show on Sales > Hit rate and Home. | M | | One category shows a hit or miss for a past week; overall rate matches SQL. |
| 12 | **Delete the hidden code**: Strategy, Planner, Forecaster, Builder, Competitors, SEO, Copilot, Attribution, Products pages and their components, `StepFlow`, `Term` entries not used, ~65 unused glossary lines, `components/dash`, `/api/v1` routes they used (update iOS app first). Update ARCHITECTURE.md (its app section (line 34) describes all of them in one very long paragraph). | L | A large part of `apps/web` (the whole app currently has about 11,500 lines of TS/TSX/CSS; I did not count the share being removed). | `npm run build` and tests pass; no route in `(app)` outside the 5 entries; ARCHITECTURE.md matches. |
| 13 | **Components pass**: replace inline styles on the 5 new screens with the 13-part kit; add `State`. | M | | `grep 'style={{'` in new screens returns 0 except dynamic widths; axe or manual keyboard walk passes. |
| 14 | **Copy pass** on landing, privacy, terms, OG image, metadata. | M | See below. | Landing hero says what the new product does; legal pages list no feature that does not exist. |

### Copy that must change

**Landing `app/(marketing)/page.tsx`:** title and description (`TITLE`: "see if your ads really pay for themselves"); hero H1 "Your AI marketing agency, in one workspace."; the `FEATURES` array (9 tiles: Strategy map, Profit forecaster, Competitor ads, SEO audit, AI copilot, Google Shopping, Profit per offer, etc. all describe hidden pages); `STEPS`; the "problem" section ("Three dashboards, three versions of the truth"); "Who is it for"; FAQ "Which platforms does it work with?" (drop Analytics, Search Console, Merchant, Shopify, Allegro Ads; add Keyword Planner and Meta Ad Library); the `ProductPreview` (shows Spend, Revenue, Blended ROAS sample dashboard in USD) must show Trends and Decisions; `opengraph-image.tsx` ("Meta · Google · TikTok · Shopify"); the platform strip. Remove all five "suggest-only" duplicates except one clear sentence in hero and one FAQ.
**Privacy `app/privacy/page.tsx`:** remove Shopify, Merchant Center, Search Console, Analytics, competitor notes, SEO audit and Strategy map paragraphs once the features are gone; add: keyword lists and demand data from Google Keyword Planner, competitor ad counts from Meta Ad Library, category mapping of products, trend scores and recommendations, approval and audit records; keep the Google Limited Use paragraph and the broader-scope warning for Google Ads. Replace "AI features (Copilot, weekly summary, campaign builder)" if the AI features are removed (they still send workspace data to Vertex until deleted).
**Terms `app/terms/page.tsx`:** "Suggest-only" section: describe the real flow (approve inside acezilla, owner applies the change, record kept). It currently promises an audit log that no code writes (`audit_log` table is unused). "Estimates are not guarantees": add trend scores and predictions with the hit rate caveat. "Your account" list: remove Shopify and Meta/TikTok wording that no longer matches.

---

## I. What I could not verify

- **Mobile in the live app.** The browser window did not shrink below desktop width when resized, so mobile screenshots were not valid. Mobile findings come from `globals.css` breakpoints only.
- **Keyboard and screen-reader behaviour.** Focus findings come from reading CSS, not from a keyboard walk or a screen reader.
- **Screenshots as files.** I looked at screenshots of Dashboard, Strategy, Connections and Attribution during the session but did not save them to disk. Text evidence and file:line references are in this report.
- **Why the dashboard disagrees with itself** (419.01 vs 306.23 spend, 2.94x vs 4.03x). I saw the numbers on screen but did not trace the cause (possible VAT or window differences). It needs a data check before the Home screen reuses any of these figures.
- **Console errors.** None were reported, but console tracking only started partway through the pass, so earlier pages are unchecked.
- **Pages with sub-flows.** I did not open `/seo/[siteId]` or the connection sub-pages beyond `/connections`; their counts come from the code.
- **Whether the three signal sources can produce category-level trends.** Keyword Planner is not implemented in the Google connector today; Meta Ad Library import exists but only works for Meta-approved accounts (ARCHITECTURE.md); the TikTok connector reads own-account data only. These are build risks for steps 8 and the brief's Phase 2, not design issues.
- **The iOS app** (`apps/ios`, uses `/api/v1/*`). Hiding or deleting pages and routes in steps 1 and 12 may break it; I did not inspect it.
- **Deployed vs local code.** I read the repo at its current state (branch `competitor-ads-merchant-search-console`, with uncommitted changes) and the live site the same day; they were consistent on every page I compared.
