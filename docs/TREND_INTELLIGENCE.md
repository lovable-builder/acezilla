# Acezilla — Trend Intelligence Platform

Dec 24, 2026 · @Ahmed

Acezilla is being rebuilt around one core idea: trend intelligence. Instead of a dashboard that reports what already happened, Acezilla becomes the system that spots what’s about to sell, tells media buying where to put budget, and then checks itself against actual sales.

## Positioning

Acezilla stops being a reporting dashboard and becomes a decision engine. It predicts which product category is about to sell before the market confirms it, tells media buying where to put budget, and checks its own predictions against real sales.

Three product lines are what this platform exists to serve, in rollout order:

1. Ceiling fans with integrated LED lighting — launching April 2027, supplied by a Chinese manufacturer under 2ACE
2. Gaming lighting — LED panels, RGB accessories, ambient gaming setups
3. TV and ambient lighting — the Rimfya line (GlowEdge frame, Infinity mirror, monitor light bars)

All future categories stay inside this electronics/LED-lighting niche — the same boundary already applied when narrowing 2acetech.pl’s catalog.

The shift in what Acezilla produces:

- Before: reports on what already happened (impressions, clicks, past Allegro orders)
- After: a weekly trend score per product category, a media-buying recommendation derived from that score, and a closed loop that checks each prediction against the sales it actually produced

## Foundation already in place

Nothing below is new infrastructure — it’s what Acezilla already connects to, and what the new layers are built on top of.

| Connector | Access | Status |
| --- | --- | --- |
| Meta/Facebook app (Facebook Login for Business) | — | Connected |
| TikTok Shop | Read-only product access | Connected, callback live |
| TikTok API for Business | Read-only reporting + ad measurement | Registered under SEVEN AM |
| Google Ads API (MCC) | Read campaign performance, changes drafted for human approval | Set up under 2ACE |
| Allegro REST API | Read-only scopes | Set up under SEVEN AM, acezilla app |
| Hosting | Vercel (acezilla.vercel.app) | Live |

This means the hard part — getting authorized, read-only pipes into the ad platforms and the Polish marketplace — is done. What’s missing is the layer that turns that data into a trend score, and the layer that turns a trend score into a decision.

## Architecture: three layers, one loop

*Diagram: Trend Radar feeds media buying, then checks itself against sales (Trend Radar → Media Buying Decisions → Sales Tracking, feeding back)*

+ Signal Inputs · Ad intelligence · Search interest · Allegro signals · Supplier growth
+ Trend Radar (highlighted)
+ Media Buying · Decisions
+ Sales Tracking
+ Signal Inputs → Trend Radar
+ Trend Radar → Media Buying
+ Media Buying → Sales Tracking
+ Sales Tracking ⇢ Trend Radar: feeds back: predicted trend score vs actual sales

- **Trend Radar** pulls ad intelligence (Meta Ad Library + a TikTok spy subscription), search interest (Google Trends via a hosted scraper), Allegro category/sales-rank movement, and AliExpress/1688 order-growth signals, and turns them into a weekly trend score per product category.
- **Media Buying Decisions** reads that score and recommends where to shift budget across the Google Ads, TikTok and Meta accounts already connected — a draft recommendation a human approves, not an autonomous spend change.
- **Sales Tracking** pulls actual Allegro orders and 2acetech.pl/rimfya.pl WooCommerce sales, then feeds them back into Trend Radar: did the category the model flagged as rising actually sell? That comparison is what makes the trend score trustworthy over time instead of a one-off guess.

## Data model

Four tables carry the whole loop. Everything else in the product is a view over these.

| Table | Key fields | Written by |
| --- | --- | --- |
| `categories` | id, name, niche (fan / gaming-light / tv-light / other-electronics), status | manual seed |
| `trend_signals` | category\_id, source (meta\_ad\_library \| tiktok\_spy \| allegro \| supplier), week, raw\_value, normalized\_score | Trend Radar, nightly |
| `trend_scores` | category\_id, week, composite\_score, direction (rising \| falling \| flat), confidence | Trend Radar, weekly rollup of `trend_signals` |
| `budget_recommendations` | category\_id, week, platform (google \| meta \| tiktok), suggested\_shift\_pct, rationale, approved\_by, approved\_at | Media Buying Decisions, reads `trend_scores` |
| `sales_actuals` | category\_id, week, platform\_or\_channel (allegro \| 2acetech \| rimfya), revenue, units | Sales Tracking, pulled from Allegro API + WooCommerce |
| `prediction_accuracy` | category\_id, week, predicted\_direction, actual\_direction, hit (boolean) | Closed loop, joins `trend_scores` to `sales_actuals` |

`prediction_accuracy` is the table that makes this more than a dashboard: every week it answers “did Trend Radar call this category correctly,” and that hit rate is what should eventually gate how much weight a recommendation gets.

## Build roadmap

**Phase 1 — Sales Tracking (do this first, it’s the cheapest and everything else needs it as ground truth)**

- Pull Allegro order history by category via the existing read-only Allegro API
- Pull 2acetech.pl and rimfya.pl WooCommerce sales by category
- Land both in `sales_actuals`, backfilled a few months so there’s a baseline before Trend Radar produces its first score

**Phase 2 — Trend Radar MVP**

- Meta Ad Library query layer, scoped to the four category niches, tracking ad count and ad longevity per advertiser
- One cheap TikTok ad-spy subscription (PiPiAds or Minea’s lowest tier) covering the same niches, since TikTok has no public ad library
- Allegro demand-signal layer: category sales-rank movement and listing-count growth, built on the same API access already in place
- Combine into a weekly `trend_scores` rollup per category

**Phase 3 — Media Buying Decisions**

- Translate `trend_scores` into a draft budget-shift recommendation per platform (Google/Meta/TikTok), written to `budget_recommendations`
- Human approves in-app before anything touches live ad accounts — no autonomous spend changes

**Phase 4 — Closed loop**

- Join `trend_scores` against `sales_actuals` into `prediction_accuracy`
- Surface hit rate per category so the trend score’s reliability is visible, not assumed
- Feed that reliability back into how much weight a recommendation gets in Phase 3

Phase 1 can ship before April; Phases 2–4 should be running well ahead of the ceiling-fan launch so the first real trend read lands on that category, not after it.

## Open decisions

**Internal tool vs. sellable product.** This plan defaults to building Trend Radar for 2ACE/Rimfya’s own four categories — that’s the scope described above, and it’s the fastest path to something useful by April. Nothing in the data model or architecture blocks turning it into a multi-tenant product later (swap a hardcoded category list for a per-tenant one, add billing), but that’s a separate build with its own cost, and it’s not assumed here. Worth revisiting once Phase 1–2 are live and the trend scores are proven on real sales.

**TikTok ad-spy vendor.** PiPiAds (\~$49/mo, TikTok-only) vs. Minea’s lowest tier (\~$34/mo, broader but less TikTok-specific). Needs a side-by-side on the actual four niches before committing to either subscription.

**How much Phase 3 automates.** The plan keeps a human in the loop on every budget shift. Whether that stays permanent policy or becomes an auto-apply-under-a-threshold rule is worth deciding once `prediction_accuracy` has enough weeks of data to trust.
