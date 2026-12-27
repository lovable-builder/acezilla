// acezilla market scanner. Every few minutes it asks acezilla whether any searches are waiting.
// For each one it opens the shop, ad library or search page in a background tab of THIS browser, reads it, and sends the results back.
// It is deliberately slow and stops at the first sign of a block.

const POLL_MIN = 1 // a cheap check; the acezilla page also wakes the scanner the moment you search
const GAP_MS = [20000, 40000] // pause between two searches on the SAME site
const SWITCH_MS = [2000, 5000] // pause when the next search is on a different site
const COOLDOWN_MS = 30 * 60 * 1000 // after any block signal
const DAY_CAP = 25 // scans per site per day: a site that keeps blocking (TikTok puzzles) no longer uses up the other sites' scans
const TAB_TIMEOUT_MS = 45000
const REFUSED_MS = 60 * 60 * 1000 // a site that refuses automated reading (Amazon's error page) is skipped this long
const NAMES = { allegro: 'Allegro', amazon: 'Amazon', aliexpress: 'AliExpress', meta_ads: 'Meta Ad Library', google_ads: 'Google Ads Transparency', google_search: 'Google search ads', tiktok: 'TikTok Creative Center', tiktok_ads: 'TikTok Ad Library', forums: 'Forums', ceneo: 'Ceneo', google_trends: 'Google Trends' }

const rand = ([a, b]) => a + Math.random() * (b - a)
// Chrome stops an idle extension worker after ~30 s, which killed batches during the pause between searches.
// Touching an extension API every 20 s counts as activity and keeps the worker alive while it waits.
const sleep = (ms) => new Promise((r) => {
  const keep = setInterval(() => { chrome.runtime.getPlatformInfo(() => {}) }, 20000)
  setTimeout(() => { clearInterval(keep); r() }, ms)
})
const get = (keys) => new Promise((r) => chrome.storage.local.get(keys, r))
const set = (obj) => new Promise((r) => chrome.storage.local.set(obj, r))

chrome.runtime.onInstalled.addListener(() => chrome.alarms.create('poll', { periodInMinutes: POLL_MIN, when: Date.now() + 5000 }))
chrome.runtime.onStartup.addListener(() => chrome.alarms.create('poll', { periodInMinutes: POLL_MIN, when: Date.now() + 5000 }))
chrome.alarms.onAlarm.addListener((a) => { if (a.name === 'poll' || a.name === 'again') poll() })
chrome.runtime.onMessage.addListener((msg, _s, send) => {
  if (msg && msg.type === 'HAND_BACK') { handBack = true; send({ ok: true }); return false }
  if (msg && msg.type === 'POLL_NOW') { if (running) { again = true; send({ ok: true, busy: true }); return false } poll().then(() => send({ ok: true })); return true }
})

let running = false
let handBack = false // you pressed Continue after solving a check in the open tab
const HAND_MS = 10 * 60 * 1000 // how long an open check tab waits for you
let again = false // a wake-up arrived mid-batch: look again as soon as this batch ends
const lastAt = {} // marketplace -> time its last page was opened

async function api(path, init) {
  const { baseUrl, token } = await get(['baseUrl', 'token'])
  if (!baseUrl || !token) throw new Error('Set the address and token in the extension options')
  const res = await fetch(baseUrl.replace(/\/$/, '') + path, { ...init, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'X-Acezilla-Scanner': chrome.runtime.getManifest().version } })
  if (!res.ok) throw new Error(`acezilla answered ${res.status}`)
  return res.json()
}

async function status(text) {
  await set({ lastStatus: { text, at: Date.now() } })
  // A purple "!" on the toolbar icon when a site waits for you (consent box, puzzle); cleared by the next normal status.
  const needs = /yourself|press retry|press continue|needs you/i.test(text || '')
  try { await chrome.action.setBadgeText({ text: needs ? '!' : '' }); if (needs) await chrome.action.setBadgeBackgroundColor({ color: '#8C70FF' }) } catch { /* ignore */ }
}

async function poll() {
  if (running) return
  running = true
  try {
    const st = await get(['cooldownUntil', 'day'])
    if (st.cooldownUntil && st.cooldownUntil > Date.now()) return status(`Paused after a block signal until ${new Date(st.cooldownUntil).toLocaleTimeString()}`)
    const today = new Date().toISOString().slice(0, 10)
    let day = st.day && st.day.date === today && st.day.bySite ? st.day : { date: today, bySite: {} }
    const { requests, more } = await api('/api/ingest/scan-requests')
    if (!requests.length) return status('Nothing waiting')
    // The server hands out a few at a time: come straight back for the rest.
    if (more) again = true
    for (let i = 0; i < requests.length; i++) {
      const r = requests[i]
      if ((day.bySite[r.marketplace] || 0) >= DAY_CAP) { await report(r.id, false, `${NAMES[r.marketplace] || r.marketplace}: today's ${DAY_CAP} scans on this site are used up (it keeps the scanner looking like a person). Other sites still work; this one resets at midnight UTC.`); continue }
      // Slow on the same site (like a person), quick when switching to another site.
      const since = Date.now() - (lastAt[r.marketplace] || 0)
      const gap = rand(GAP_MS)
      await set({ current: { keyword: r.keyword, marketplace: r.marketplace, at: Date.now(), waitUntil: since < gap ? Date.now() + gap - since : null } })
      if (since < gap) await sleep(gap - since)
      else if (i > 0) await sleep(rand(SWITCH_MS))
      day.bySite[r.marketplace] = (day.bySite[r.marketplace] || 0) + 1
      await set({ day, current: { keyword: r.keyword, marketplace: r.marketplace, at: Date.now(), waitUntil: null } })
      await status(`Scanning "${r.keyword}" on ${NAMES[r.marketplace] || 'Allegro'}…`)
      started(r.id)
      lastAt[r.marketplace] = Date.now()
      const { refusedUntil = {} } = await chrome.storage.local.get('refusedUntil') // the service worker sleeps, so this lives in storage
      if ((refusedUntil[r.marketplace] || 0) > Date.now()) { await report(r.id, false, `${NAMES[r.marketplace] || r.marketplace} refused the page less than an hour ago, so it is skipped for now. Open the site once yourself in Chrome, then press Retry later.`); continue }
      const out = await scan(r.keyword, r.marketplace, r.kind === 'competitor', r.country || 'PL')
      if (out.refused) { await chrome.storage.local.set({ refusedUntil: { ...refusedUntil, [r.marketplace]: Date.now() + REFUSED_MS } }); await report(r.id, false, out.error); await status(out.error); continue }
      if (out.needsYou) { await report(r.id, false, out.error); await status(out.error); continue }
      if (out.blocked) {
        await report(r.id, false, `${NAMES[r.marketplace] || 'Allegro'} asked for a check (${out.reason}). Scanner paused for 30 minutes.`)
        await set({ cooldownUntil: Date.now() + COOLDOWN_MS })
        return status('Blocked: paused for 30 minutes')
      }
      if (!out.offers.length && out.offerTotal == null) { await report(r.id, false, out.error || 'Nothing could be read from the page'); continue }
      await api('/api/ingest/scan-result', { method: 'POST', body: JSON.stringify({ requestId: r.id, ok: true, offerTotal: out.offerTotal, offers: out.offers, currency: out.currency || null, trend: out.trend || null }) })
      await status(`Scanned "${r.keyword}" on ${NAMES[r.marketplace] || 'Allegro'}: ${out.offers.length} offers`)
    }
  } catch (e) {
    await status(`Error: ${e && e.message ? e.message : e}`)
  } finally {
    running = false
    await set({ current: null })
    if (again) { again = false; setTimeout(poll, 1500) }
  }
}

function started(requestId) {
  api('/api/ingest/scan-result', { method: 'POST', body: JSON.stringify({ requestId, stage: 'started' }) }).catch(() => {})
}

async function report(requestId, ok, error) {
  try { await api('/api/ingest/scan-result', { method: 'POST', body: JSON.stringify({ requestId, ok, error }) }) } catch (_e) { /* the request will return to the queue by itself */ }
}

function waitForLoad(tabId) {
  return new Promise((resolve) => {
    const done = (v) => { chrome.tabs.onUpdated.removeListener(fn); clearTimeout(t); resolve(v) }
    const fn = (id, info) => { if (id === tabId && info.status === 'complete') done(true) }
    const t = setTimeout(() => done(false), TAB_TIMEOUT_MS)
    chrome.tabs.onUpdated.addListener(fn)
  })
}

// What changes per market (acezilla sends the country with each search). Readers run inside the page, so they get these as arguments.
const MARKET = {
  PL: { google: 'www.google.pl', hl: 'pl', amazon: 'www.amazon.pl', ali: 'pl.aliexpress.com', forums: ['elektroda.pl', 'wykop.pl', 'reddit.com'] },
  DE: { google: 'www.google.de', hl: 'de', amazon: 'www.amazon.de', ali: 'de.aliexpress.com', forums: ['gutefrage.net', 'computerbase.de', 'reddit.com'] },
}

async function scan(keyword, marketplace, competitor = false, country = 'PL') {
  const M = MARKET[country] ? country : 'PL'
  const C = MARKET[M]
  const amazon = marketplace === 'amazon'
  const ali = marketplace === 'aliexpress'
  const aliSlug = keyword.trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '')
  const q = encodeURIComponent(keyword)
  // Market research keywords are searched on TikTok exactly as typed. A competitor name drops short words like "z", which
  // match every "Sp. z o.o." company.
  const ttWords = keyword.trim().split(/\s+/).filter((w) => w.length >= 4)
  const ttTerm = (competitor && ttWords.length ? ttWords.join(' ') : keyword.trim()).slice(0, 50)
  const PAGES = {
    meta_ads: [`https://www.facebook.com/ads/library/?active_status=active&ad_type=all&country=${M}&q=${q}&search_type=keyword_unordered&media_type=all`, readMeta],
    google_ads: [`https://adstransparency.google.com/?region=${M}&domain=${q}`, readGoogleAds],
    google_search: [`https://${C.google}/search?q=${q}&hl=${C.hl}&gl=${M.toLowerCase()}&pws=0`, readGoogleSearchAds],
    forums: [`https://${C.google}/search?q=${encodeURIComponent(`${keyword} (${C.forums.map((f) => `site:${f}`).join(' OR ')})`)}&hl=${C.hl}&gl=${M.toLowerCase()}&pws=0&num=30`, readForums],
    ceneo: [`https://www.ceneo.pl/;szukaj-${encodeURIComponent(keyword.trim()).replace(/%20/g, '+')}`, readCeneo],
    tiktok: ['https://ads.tiktok.com/business/creativecenter/inspiration/popular/hashtag/pc/en?countryCode=${M}&period=30', readTikTok],
    tiktok_ads: [`https://library.tiktok.com/ads?region=${M}&adv_name=${encodeURIComponent(ttTerm)}&query_type=1&sort_type=last_shown_date,desc&ad_type=0&ad_status=1`, readTikTokAds],
    // Google Trends blocks acezilla's server often; from your own browser it answers. The page is only the place to ask from.
    google_trends: [`https://trends.google.com/trends/?geo=${M}`, readTrends],
  }
  const page = PAGES[marketplace]
  const url = page ? page[0] : amazon ? `https://${C.amazon}/s?k=${encodeURIComponent(keyword)}`
    : ali ? `https://${C.ali}/w/wholesale-${encodeURIComponent(aliSlug)}.html?shipFromCountry=${M}` // only offers shipped from inside the market: what a local buyer compares with
    : `https://allegro.pl/listing?string=${encodeURIComponent(keyword)}`
  const tab = await chrome.tabs.create({ url, active: false })
  const func = page ? page[1] : amazon ? readAmazon : ali ? readAliExpress : readListing
  const readOnce = async () => {
    const [res] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func, args: marketplace === 'tiktok_ads' ? [ttTerm] : marketplace === 'google_trends' ? [keyword, M, C.hl] : amazon ? [C.amazon] : ali ? [C.ali] : marketplace === 'forums' ? [C.forums] : [], world: ali ? 'MAIN' : 'ISOLATED' })
    return res && res.result ? res.result : { blocked: false, offers: [], offerTotal: null }
  }
  // Cards often load lazily (AliExpress especially). If nothing was read, scroll like a person and read again, up to twice.
  const readAll = async () => {
    for (let attempt = 0; ; attempt++) {
      const r = await readOnce()
      if (r.blocked || r.refused || r.needsYou || r.offers.length || r.offerTotal != null || attempt >= 2) {
        if (marketplace === 'google_ads' && !r.blocked && !r.needsYou) await googleDates(tab.id, r.offers)
        return r
      }
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => window.scrollBy({ top: window.innerHeight * 1.5, behavior: 'smooth' }) })
      await sleep(3500 + Math.random() * 2500)
    }
  }
  try {
    const loaded = await waitForLoad(tab.id)
    if (!loaded) return { blocked: false, offers: [], offerTotal: null }
    // Let the cards render like a person waiting for the page; the ad and trend pages are slower to fill in.
    await sleep(page ? 7000 + Math.random() * 4000 : 3000 + Math.random() * 3000)
    const r = await readAll()
    // A puzzle, captcha or cookie banner: keep the tab open in front of you and wait until you have dealt with it.
    return r.needsYou ? await handOver(tab.id, url, marketplace, r, readOnce, readAll) : r
  } catch (e) {
    return { blocked: false, offers: [], offerTotal: null }
  } finally {
    try { await chrome.tabs.remove(tab.id) } catch (_e) { /* already closed */ }
  }
}

// The site wants a person (puzzle, captcha, cookie choice). The scanner never solves these: it brings the tab to the front,
// shows a bar with a Continue button, and waits up to 10 minutes. It carries on by itself as soon as the results show,
// or when you press Continue (on the bar or in acezilla). Closing the tab gives up.
async function handOver(tabId, url, marketplace, first, readOnce, readAll) {
  const site = NAMES[marketplace] || marketplace
  handBack = false
  try {
    const t = await chrome.tabs.update(tabId, { active: true })
    await chrome.windows.update(t.windowId, { focused: true })
  } catch (_e) { return first }
  const { current } = await get(['current'])
  await set({ current: { ...(current || {}), waitingForYou: true, waitingSince: Date.now() } })
  await status(`${site} needs you: solve the check in the tab that just opened, then press Continue`)
  const origin = new URL(url).origin
  const deadline = Date.now() + HAND_MS
  try {
    while (Date.now() < deadline) {
      let tab
      try { tab = await chrome.tabs.get(tabId) } catch (_e) { return { ...first, error: `${site}: the tab was closed before the check was done. Press Retry when you are ready.` } }
      if (tab.status === 'complete') {
        try { await chrome.scripting.executeScript({ target: { tabId }, func: showHandBar, args: [site] }) } catch (_e) { /* a page we may not touch */ }
      }
      if (handBack) {
        handBack = false
        // Back to the search page itself (the check may have left you somewhere else), then read it.
        if (!(tab.url || '').startsWith(origin)) { await chrome.tabs.update(tabId, { url }); await waitForLoad(tabId); await sleep(5000) }
        const r = await readAll()
        if (!r.needsYou) return r
        await status(`${site} still shows a check. Solve it in the open tab, then press Continue again`)
      } else if (tab.status === 'complete' && (tab.url || '').startsWith(origin)) {
        // Solved without pressing Continue: the results are on the page.
        try {
          const r = await readOnce()
          if (!r.needsYou && !r.blocked && (r.offers.length || r.offerTotal != null)) return await readAll()
        } catch (_e) { /* page still changing */ }
      }
      await sleep(4000)
    }
    return { ...first, error: `${site} wanted a check and it was not solved within 10 minutes. Press Retry and solve it in the tab that opens.` }
  } finally {
    const { current: c } = await get(['current'])
    if (c) await set({ current: { ...c, waitingForYou: false } })
  }
}

// Runs inside the site's tab: a bar at the top with a Continue button. Adds itself once; reappears after the page reloads.
function showHandBar(site) {
  if (document.getElementById('acezilla-hand-bar')) return
  const bar = document.createElement('div')
  bar.id = 'acezilla-hand-bar'
  bar.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:2147483647;display:flex;gap:12px;align-items:center;justify-content:center;padding:10px 16px;background:#111827;color:#fff;font:600 14px system-ui,sans-serif;box-shadow:0 2px 8px rgba(0,0,0,.3)'
  const text = document.createElement('span')
  text.textContent = `acezilla scanner: ${site} wants a check. Solve it yourself here, then press Continue. The scanner waits up to 10 minutes.`
  const btn = document.createElement('button')
  btn.textContent = 'Continue'
  btn.style.cssText = 'padding:6px 14px;border-radius:8px;border:0;background:#fff;color:#111827;font:600 14px system-ui,sans-serif;cursor:pointer'
  btn.onclick = () => { btn.disabled = true; btn.textContent = 'Reading the page…'; chrome.runtime.sendMessage({ type: 'HAND_BACK' }, () => void chrome.runtime.lastError) }
  bar.append(text, btn)
  document.documentElement.appendChild(bar)
}

// The Google list shows no dates: each ad's own page does ("First shown" / "Last shown"). Open up to 16 of them in the same
// tab, one after another at a reading pace, and copy the dates onto the ads. Stops at the first check page.
async function googleDates(tabId, offers) {
  for (const o of offers.slice(0, 16)) {
    if (!o.url) continue
    try {
      await chrome.tabs.update(tabId, { url: o.url })
      if (!(await waitForLoad(tabId))) continue
      await sleep(3500 + Math.random() * 2500)
      const [res] = await chrome.scripting.executeScript({ target: { tabId }, func: readGoogleCreative })
      const d = res && res.result
      if (!d || d.blocked) break
      if (d.first) {
        o.started = d.first; o.ended = d.last
        o.sold = Math.max(0, Math.round(((d.last ? Date.parse(d.last) : Date.now()) - Date.parse(d.first)) / 86400000))
        o.soldKind = 'days'
      }
    } catch (_e) { /* skip this ad */ }
  }
}

// Runs inside one Google ad page. Self-contained. English: "First shown: Oct 29, 2026"; Polish: "Pierwsze wyświetlenie: 29 paź 2026".
function readGoogleCreative() {
  const text = (document.body && document.body.innerText) || ''
  if (/unusual traffic|nietypowy ruch|ungewöhnlichen Datenverkehr|captcha/i.test(text.slice(0, 4000))) return { blocked: true }
  const MONTHS = { sty: 0, lut: 1, mar: 2, kwi: 3, maj: 4, cze: 5, lip: 6, sie: 7, wrz: 8, paź: 9, paz: 9, lis: 10, gru: 11, jan: 0, feb: 1, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 }
  const at = (label) => {
    const m = text.match(new RegExp(label + '\\s*:?\\s*(?:(\\d{1,2})\\s+([A-Za-ząćęłńóśźż]{3,})\\.?\\s+(\\d{4})|([A-Za-z]{3,})\\.?\\s+(\\d{1,2}),?\\s+(\\d{4}))', 'i'))
    if (!m) return null
    const [y, mon, d] = m[1] ? [m[3], m[2], m[1]] : [m[6], m[4], m[5]]
    const mo = MONTHS[mon.toLowerCase().slice(0, 3)]
    return mo === undefined ? null : `${y}-${String(mo + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`
  }
  return { blocked: false, first: at('(?:First shown|Pierwsze wyświetlenie|Po raz pierwszy wyświetlon\\w*)'), last: at('(?:Last shown|Ostatnie wyświetlenie|Ostatnio wyświetlon\\w*)') }
}

// Runs inside the Allegro page. Self-contained: it can use nothing from this file.
// Allegro answers in Polish or English depending on the browser, so every pattern covers both.
function readListing() {
  const text = (document.body && document.body.innerText) || ''
  const url = location.href
  if (/captcha|challenge|datadome/i.test(url) || /Aplikacja przekroczy[łl]a limit|Potwierdź,? że nie jesteś robotem|Access denied|unusual traffic|confirm you are not a robot/i.test(text.slice(0, 4000))) {
    return { blocked: true, reason: 'check page', offers: [], offerTotal: null }
  }
  const totalM = text.match(/(\d[\d\s\u00a0]*)\s*(?:ofert|offers|wynik|results)/i)
  const offerTotal = totalM ? parseInt(totalM[1].replace(/[\s\u00a0]/g, ''), 10) : null
  const num = (s) => parseFloat(s.replace(/[\s\u00a0\u202f]/g, '').replace(',', '.'))
  // Sponsored cards link through a click-tracking address that carries the real offer in its query, so look in the decoded link as well.
  // Product cards carry ?offerId=; sponsored cards go through /events/clicks?redirect=/oferta/<id>. Never fall back to other
  // digits in the link: the click tracker's "ts" is a 13-digit timestamp that once got stored as the offer id.
  const offerId = (card) => {
    for (const a of card.querySelectorAll('a[href]')) {
      let u
      try { u = new URL(a.getAttribute('href') || '', 'https://allegro.pl') } catch (_e) { continue }
      const direct = u.searchParams.get('offerId')
      if (direct && /^\d{8,12}$/.test(direct)) return direct
      let path = u.pathname
      const redirect = u.searchParams.get('redirect')
      if (redirect) { try { const r = new URL(redirect, 'https://allegro.pl'); path = r.pathname; const o = r.searchParams.get('offerId'); if (o && /^\d{8,12}$/.test(o)) return o } catch (_e) { /* ignore */ } }
      const m = path.match(/\/oferta\/(?:[^/]*-)?(\d{8,12})$/)
      if (m) return m[1]
    }
    return null
  }
  const offers = []
  const seen = new Set()
  for (const card of document.querySelectorAll('article')) {
    const id = offerId(card)
    if (!id || seen.has(id)) continue
    seen.add(id)
    const t = (card.innerText || '').replace(/\s+/g, ' ')
    const name = ((card.querySelector('h2') || card.querySelector('a') || {}).innerText || '').trim().slice(0, 120)
    // "-5% PLN 349.99 price from 30 days | PLN 332.49": drop the old 30-day price so the current one is read.
    const tp = t.replace(/PLN\s*[\d\s\u00a0\u202f.,]+\s*(?:price from 30 days|najniższa cena z 30 dni|cena z 30 dni)/gi, '').replace(/[\d\s\u00a0\u202f.,]+\s*zł\s*(?:najniższa cena z 30 dni|cena z 30 dni)/gi, '')
    const priceM = tp.match(/PLN\s*(\d{1,3}(?:[\s\u00a0\u202f]\d{3})*(?:[,.]\d{2}))/i) || tp.match(/(\d{1,3}(?:[\s\u00a0\u202f]\d{3})*(?:[,.]\d{2}))\s*zł/i)
    const soldM = t.match(/Sprzedano\s+([\d\s\u00a0,.]+(?:\s*tys\.?)?)\s*szt/i)
      || t.match(/(\d[\d\s\u00a0]*)\s*(?:osób|osoby|osoba|people|persons?)\s*(?:ostatnio\s*)?(?:recently\s*)?(?:kupi|purchased|bought)/i)
    let sold = null
    let soldKind = null
    if (soldM) { soldKind = /Sprzedano/i.test(soldM[0]) ? 'total' : 'recent'; const raw = soldM[1]; sold = /tys/i.test(soldM[0]) ? Math.round(num(raw) * 1000) : parseInt(raw.replace(/[\s\u00a0,.]/g, ''), 10) }
    const revM = t.match(/\((\d{1,6})\)/) || t.match(/(\d{1,6})\s*(?:opini[ai]|recenzj[ai]|reviews?|ratings?)/i)
    const rateM = t.match(/\b([1-5][,.]\d{1,2})\s*\(\s*\d{1,6}\s*\)/)
    const img = card.querySelector('img')
    offers.push({
      url: `https://allegro.pl/oferta/${id}`, image: img ? (img.getAttribute('src') || img.getAttribute('data-src') || '') : '', rating: rateM ? parseFloat(rateM[1].replace(',', '.')) : null,
      id, name, price: priceM ? num(priceM[1]) : null, sold: Number.isFinite(sold) ? sold : null, soldKind: Number.isFinite(sold) ? soldKind : null,
      reviews: revM ? parseInt(revM[1], 10) : null, sponsored: /Sponsorowane|Sponsored|Promowane|Promoted/i.test(t),
    })
    if (offers.length >= 48) break
  }
  return { blocked: false, offers, offerTotal: Number.isFinite(offerTotal) ? offerTotal : null }
}

// Runs inside the Amazon.pl page. Self-contained. Amazon.pl shows no "bought last month" figure, so `sold` carries the review count,
// which is a running total (kind "total"): the radar uses how fast it grows between scans.
function readAmazon(host = 'www.amazon.pl') {
  const text = (document.body && document.body.innerText) || ''
  // Amazon's refusal page ("Tut uns Leid! ... technischer Fehler" / "Przepraszamy ... błąd"): it blocks automated reading.
  // Not a check you can solve, so only this site is skipped for a while; the other sites keep running.
  if (!document.querySelector('div[data-component-type="s-search-result"]') && /Tut uns Leid|technischer Fehler aufgetreten|Coś poszło nie tak|wystąpił błąd techniczny|Sorry! Something went wrong/i.test(text.slice(0, 2000))) {
    return { blocked: false, refused: true, offers: [], offerTotal: null, error: `${host.replace(/^www\./, '')} refused the page. Open ${host.replace(/^www\./, '')} once yourself in Chrome (choose a cookie option, do one search), then press Retry in about an hour. The other sites still run.` }
  }
  if (document.querySelector('form[action*="validateCaptcha"]') || /Enter the characters you see|Wpisz znaki, które widzisz|Przepraszamy, musimy sprawdzić|Sorry, we just need to make sure|Geben Sie die Zeichen unten ein|Klicke auf die Schaltfläche unten/i.test(text.slice(0, 3000))) {
    return { blocked: true, reason: 'captcha', offers: [], offerTotal: null }
  }
  const num = (s) => parseFloat(s.replace(/[\s\u00a0\u202f.]/g, '').replace(',', '.'))
  const totalM = text.match(/z\s+(?:ponad\s+)?([\d\s\u00a0]+)\s+wynik/i) || text.match(/von\s+(?:über\s+)?([\d.]+)\s+Ergebnis/i) || text.match(/of\s+(?:over\s+)?([\d,]+)\s+results/i)
  const offerTotal = totalM ? parseInt(totalM[1].replace(/[\s\u00a0,.]/g, ''), 10) : null
  const offers = []
  for (const card of document.querySelectorAll('div[data-component-type="s-search-result"][data-asin]')) {
    const id = card.getAttribute('data-asin')
    if (!id) continue
    const whole = card.querySelector('.a-price .a-price-whole')
    const frac = card.querySelector('.a-price .a-price-fraction')
    let price = null
    if (whole) { const w = whole.textContent.replace(/[^\d]/g, ''); const f = frac ? frac.textContent.replace(/[^\d]/g, '') : '00'; price = parseFloat(w + '.' + (f || '00')) }
    const revEl = card.querySelector('a[aria-label$="ocen(y)"], a[aria-label$="ocena"], a[aria-label$="ocen"], a[aria-label$="ratings"], a[aria-label$="Bewertungen"], a[aria-label$="Bewertung"]')
    const revNum = revEl ? parseInt((revEl.getAttribute('aria-label') || '').replace(/[^\d]/g, ''), 10) : null
    const t = (card.innerText || '').replace(/\s+/g, ' ')
    const h2 = card.querySelector('h2')
    const rateEl = card.querySelector('[aria-label*=" z 5"], [aria-label*=" von 5"], [aria-label*="out of 5"], .a-icon-alt')
    const rateM = ((rateEl && (rateEl.getAttribute('aria-label') || rateEl.textContent)) || '').match(/([1-5][,.]\d)/)
    const img = card.querySelector('img.s-image')
    offers.push({
      url: `https://${host}/dp/${id}`, image: img ? img.getAttribute('src') || '' : '', rating: rateM ? parseFloat(rateM[1].replace(',', '.')) : null,
      id, name: ((h2 && h2.innerText) || '').trim().slice(0, 120), price: Number.isFinite(price) ? price : null,
      sold: Number.isFinite(revNum) ? revNum : null, soldKind: Number.isFinite(revNum) ? 'total' : null,
      reviews: Number.isFinite(revNum) ? revNum : null, sponsored: /Sponsorowane|Sponsored|Gesponsert/i.test(t),
    })
    if (offers.length >= 48) break
  }
  return { blocked: false, offers, offerTotal: Number.isFinite(offerTotal) ? offerTotal : null }
}

// Runs inside the AliExpress page. Self-contained. Each card is one link to /item/<id>.html and shows "N sprzedano" / "N sold",
// a running total of orders (kind "total"), so the radar uses how fast it grows between scans.
function readAliExpress(host = 'pl.aliexpress.com') {
  const text = (document.body && document.body.innerText) || ''
  if (/punish|captcha|_____tmd_____/i.test(location.href) || document.querySelector('#nocaptcha, .nc_wrapper, iframe[src*="captcha"]') || /Przesuń suwak|slide to verify|Schieberegler|Sorry, we have detected unusual traffic/i.test(text.slice(0, 3000))) {
    return { blocked: true, reason: 'slider check', offers: [], offerTotal: null }
  }
  // 1) The page ships its results as data (window._dida_config_). This works even when Chrome has not drawn the cards,
  //    which happens in background tabs. Runs in the page's own world for this reason.
  try {
    const mods = window._dida_config_ && window._dida_config_._init_data_ && window._dida_config_._init_data_.data.data.root.fields.mods
    const list = mods && mods.itemList && mods.itemList.content
    if (Array.isArray(list)) {
      let currency = null
      const offers = list.filter((it) => it && /^\d{6,}$/.test(String(it.productId))).slice(0, 48).map((it) => {
        const sp = it.prices && it.prices.salePrice
        if (sp && sp.currencyCode) currency = sp.currencyCode
        const sold = it.trade ? parseInt(String(it.trade.realTradeCount || '').replace(/\D/g, ''), 10) : NaN
        const img = it.image && it.image.imgUrl ? (it.image.imgUrl.startsWith('//') ? 'https:' + it.image.imgUrl : it.image.imgUrl) : ''
        const ev = it.evaluation || {}
        return {
          id: String(it.productId), url: `https://${host}/item/${it.productId}.html`, image: img,
          name: String((it.title && (it.title.displayTitle || it.title.seoTitle)) || '').slice(0, 120),
          price: sp && typeof sp.minPrice === 'number' ? sp.minPrice : null,
          sold: Number.isFinite(sold) ? sold : null, soldKind: Number.isFinite(sold) ? 'total' : null,
          rating: typeof ev.starRating === 'number' ? ev.starRating : null, reviews: null,
          sponsored: it.productType === 'gem' || it.productType === 'ad',
        }
      })
      if (offers.length) return { blocked: false, offers, offerTotal: null, currency }
      if (list.length === 0) return { blocked: false, offers: [], offerTotal: 0 } // a real "nothing ships from Poland"
    }
  } catch (_e) { /* fall back to reading the cards */ }

  // 2) Fallback: read the drawn product cards.
  const num = (s) => parseFloat(s.replace(/[\s\u00a0\u202f]/g, '').replace(',', '.'))
  const offers = []
  const seen = new Set()
  let currency = null
  for (const a of document.querySelectorAll('a[href*="/item/"]')) {
    const m = (a.getAttribute('href') || '').match(/\/item\/(\d{6,})\.html/)
    if (!m || seen.has(m[1])) continue
    const t = (a.innerText || '').replace(/\s+/g, ' ')
    const soldM = t.match(/([\d\s\u00a0.,]+)\s*(tys\.?|k)?\s*\+?\s*(?:sprzedano|sprzedanych|sold|verkauft)/i)
    let priceM = t.match(/(\d{1,3}(?:[\s\u00a0\u202f]\d{3})*(?:,\d{1,2})?)\s*zł/i) || t.match(/PLN\s*(\d[\d\s,.]*)/i)
    if (priceM) currency = 'PLN'
    else if ((priceM = t.match(/US\s?\$\s*(\d[\d,]*(?:\.\d{1,2})?)/))) { currency = 'USD'; priceM = [priceM[0], priceM[1].replace(/,/g, '')] }
    else if ((priceM = t.match(/€\s*(\d[\d\s.]*(?:,\d{1,2})?)|(\d[\d\s.]*(?:,\d{1,2})?)\s*€/))) { currency = 'EUR'; priceM = [priceM[0], (priceM[1] || priceM[2]).replace(/\./g, '')] }
    if (!soldM && !priceM) continue // a link that is not a product card
    seen.add(m[1])
    let sold = null
    if (soldM) { const base = parseInt(soldM[1].replace(/[\s\u00a0.,]/g, ''), 10); sold = soldM[2] ? Math.round(num(soldM[1]) * 1000) : base }
    const title = a.querySelector('h1, h2, h3, [title]')
    const rateM = t.match(/(?:sprzedano|sold)\s*([1-5][.,]\d)\s*\((\d{1,7})\)/i) || t.match(/\b([1-5][.,]\d)\s*\((\d{1,7})\)/)
    const img = a.querySelector('img')
    offers.push({
      url: `https://${host}/item/${m[1]}.html`, image: img ? img.getAttribute('src') || '' : '', rating: rateM ? parseFloat(rateM[1].replace(',', '.')) : null,
      id: m[1], name: (((title && (title.getAttribute('title') || title.innerText)) || t).trim()).slice(0, 120),
      price: priceM ? num(priceM[1]) : null, sold: Number.isFinite(sold) ? sold : null, soldKind: Number.isFinite(sold) ? 'total' : null,
      reviews: rateM ? parseInt(rateM[2], 10) : null, sponsored: /Reklama|\bAd\b|Sponsored/i.test(t),
    })
    if (offers.length >= 48) break
  }
  if (!offers.length && /Nie znaleziono|Brak wynik|nie znaleźliśmy|No results|couldn.t find|did not match any/i.test(text.slice(0, 6000))) return { blocked: false, offers, offerTotal: 0 }
  return { blocked: false, offers, offerTotal: null, currency, error: offers.length ? undefined : 'AliExpress showed no product cards (the page may still have been loading)' }
}

// ---- Public ad and trend pages. Each reader runs inside its page and is self-contained. ----

// Meta Ad Library: how many ads are active in Poland for the keyword, and for each ad its advertiser and start date.
async function readMeta() {
  // Meta loads more ads as you scroll: scroll a few times, like reading down the page, until about 60 ads are on screen.
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  const count = () => (((document.body && document.body.innerText) || '').match(/(?:Identyfikator biblioteki|Library ID):\s*\d{6,}/g) || []).length
  for (let i = 0, still = 0, last = count(); i < 6 && last < 60 && still < 2; i++) {
    window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' })
    await wait(2500 + Math.random() * 1000)
    const n = count(); still = n === last ? still + 1 : 0; last = n
  }
  const num = (raw, suffix) => {
    const s = String(raw || '').trim()
    if (!suffix) return parseInt(s.replace(/[^\d]/g, ''), 10)
    const base = parseFloat(s.replace(/[\s\u00a0]/g, '').replace(',', '.'))
    return Math.round(base * (/^(tys|k)/i.test(suffix) ? 1e3 : 1e6))
  }
  const text = (document.body && document.body.innerText) || ''
  if (/checkpoint|login/.test(location.pathname) || /Tymczasowo zablokowano|temporarily blocked|Too many requests|Musisz się zalogować|You must log in/i.test(text.slice(0, 5000))) {
    return { blocked: true, reason: 'Meta check page', offers: [], offerTotal: null }
  }
  let total = null
  const m1 = text.match(/Liczba wyników\s*[:~]?\s*~?\s*([\d\s\u00a0.,]+)\s*(tys\.?|mln)?/i)
  const m2 = text.match(/~\s*([\d.,\s\u00a0]+)\s*(K|M)?\s*results?/i)
  if (m1) total = num(m1[1], m1[2]); else if (m2) total = num(m2[1], m2[2])
  else if (/Brak reklam|No ads match|0 wyników|0 results/i.test(text)) total = 0
  const MONTHS = { sty: 0, lut: 1, mar: 2, kwi: 3, maj: 4, cze: 5, lip: 6, sie: 7, wrz: 8, paź: 9, paz: 9, lis: 10, gru: 11, jan: 0, feb: 1, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 }
  const offers = []
  const marks = [...text.matchAll(/(?:Identyfikator biblioteki|Library ID):\s*(\d{6,})/g)]
  for (let i = 0; i < marks.length && offers.length < 60; i++) {
    const seg = text.slice(marks[i].index, i + 1 < marks.length ? marks[i + 1].index : text.length)
    // The first date after the Library ID is when the ad started. Meta writes it "29 lis 2026" in Polish and "Nov 29, 2026" in
    // English, and a finished ad shows a range ("Nov 1, 2026 - Dec 20, 2026"): the second date is when it stopped.
    const iso = (y, mon, d) => { const mo = MONTHS[String(mon).toLowerCase().slice(0, 3)]; return mo === undefined ? null : `${y}-${String(mo + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}` }
    const dates = []
    for (const m of seg.matchAll(/(\d{1,2})\s+([A-Za-ząćęłńóśźż]{3,})\.?\s+(\d{4})|([A-Za-z]{3,})\.?\s+(\d{1,2}),?\s+(\d{4})/g)) {
      const v = m[1] ? iso(m[3], m[2], m[1]) : iso(m[6], m[4], m[5])
      if (v) dates.push({ v, at: m.index, end: m.index + m[0].length })
      if (dates.length >= 2) break
    }
    const started = dates[0] ? dates[0].v : null
    const ended = dates[1] && /^\s*[-–—]\s*$/.test(seg.slice(dates[0].end, dates[1].at)) ? dates[1].v : null
    const lines = seg.split('\n').map((l) => l.trim()).filter(Boolean)
    const sp = lines.findIndex((l) => /^(Sponsorowane|Sponsored|Gesponsert)$/i.test(l))
    const name = sp > 0 ? lines[sp - 1] : ''
    // The ad's own words (after "Sponsored"), so the app can keep only ads that really talk about the keyword.
    const body = (sp >= 0 ? lines.slice(sp + 1) : lines.slice(1)).filter((l) => !/^(Zobacz szczegóły reklamy|See ad details|Zobacz podsumowanie|See summary details|Ta reklama ma wiele wersji|This ad has multiple versions|Otwórz menu rozwijane|Open drop-down|Platformy|Platforms|Aktywne|Active|Nieaktywne|Inactive|Kup teraz|Shop now|Dowiedz się więcej|Learn more|Wyślij wiadomość|Send message)$/i.test(l)).join(' ').slice(0, 300)
    const days = started ? Math.max(0, Math.round(((ended ? Date.parse(ended) : Date.now()) - Date.parse(started)) / 86400000)) : null
    offers.push({ url: `https://www.facebook.com/ads/library/?id=${marks[i][1]}`, id: marks[i][1], name: name.slice(0, 120), price: null, sold: days, soldKind: null, reviews: null, sponsored: true, started, ended, text: body })
  }
  return { blocked: false, offers, offerTotal: Number.isFinite(total) ? total : null }
}

// Google Ads Transparency Center: how many ads a competitor's website has in Poland, and which advertiser accounts run them.
function readGoogleAds() {
  const text = (document.body && document.body.innerText) || ''
  if (/unusual traffic|nietypowy ruch|ungewöhnlichen Datenverkehr|captcha/i.test(text.slice(0, 4000))) return { blocked: true, reason: 'Google check page', offers: [], offerTotal: null }
  let total = null
  const m = text.match(/~?\s*([\d\s\u00a0.,]+)\s*(tys\.?|K|mln|M)?\s*(?:reklam\w*|ads)\b/i)
  if (m && /\d/.test(m[1])) { const s = m[1].trim(); total = m[2] ? Math.round(parseFloat(s.replace(/[\s\u00a0]/g, '').replace(',', '.')) * (/^(tys|k)/i.test(m[2]) ? 1e3 : 1e6)) : parseInt(s.replace(/[^\d]/g, ''), 10) }
  else if (/Brak reklam|No ads|Nie znaleziono/i.test(text)) total = 0
  const offers = []
  const seen = new Set()
  for (const a of document.querySelectorAll('a[href*="/creative/CR"]')) {
    const id = ((a.getAttribute('href') || '').match(/(CR\d{10,})/) || [])[1]
    if (!id || seen.has(id)) continue
    seen.add(id)
    let box = a, name = ''
    for (let up = 0; up < 5 && box; up++) {
      box = box.parentElement
      const lines = ((box && box.innerText) || '').split('\n').map((l) => l.trim()).filter((l) => l && !/^(Zweryfikowano|Verified|Niezweryfikowano|videocam|_videocam_)$/i.test(l))
      if (lines.length) { name = lines[0]; break }
    }
    const img = a.querySelector('img')
    offers.push({ id, url: a.href, image: img ? img.getAttribute('src') || '' : '', name: name.slice(0, 120), price: null, sold: null, soldKind: null, reviews: null, sponsored: true })
    if (offers.length >= 48) break
  }
  return { blocked: false, offers, offerTotal: Number.isFinite(total) ? total : null }
}

// Google search results for a keyword in Poland: which shops pay to appear (text ads and shopping ads marked "Sponsorowane").
// Reads only what is on the page. A check page or the cookie banner stops it: the person answers those, never the scanner.
function readGoogleSearchAds() {
  const text = (document.body && document.body.innerText) || ''
  if (/\/sorry\//.test(location.pathname) || /unusual traffic|nietypowy ruch|ungewöhnlichen Datenverkehr|captcha/i.test(text.slice(0, 4000))) return { blocked: true, reason: 'Google check page', offers: [], offerTotal: null }
  if (/consent\.google/.test(location.hostname) || /Zanim przejdziesz do Google|Before you continue to Google|Bevor Sie zu Google weitergehen/i.test(text.slice(0, 2000))) {
    return { blocked: false, needsYou: true, offers: [], offerTotal: null, error: 'Google shows its cookie banner. Open Google (google.pl or google.de) in Chrome, choose an option yourself, then press Retry.' }
  }
  const hostOf = (href) => {
    try {
      const u = new URL(href, location.href)
      const inner = u.searchParams.get('adurl') || u.searchParams.get('url') || u.searchParams.get('q')
      const h = (inner && /^https?:/.test(inner) ? new URL(inner) : u).hostname.toLowerCase().replace(/^www\./, '')
      return /(^|\.)(google|googleadservices|doubleclick|gstatic|youtube)\.[a-z.]+$/.test(h) ? null : h
    } catch (_e) { return null }
  }
  const boxes = new Set(document.querySelectorAll('[data-text-ad], .pla-unit, [data-pla-slot-pos], #tads, #tadsb, #bottomads, .commercial-unit-desktop-top, .commercial-unit-desktop-rhs'))
  for (const el of document.querySelectorAll('span, div')) {
    const t = (el.textContent || '').trim()
    if ((t === 'Sponsorowane' || t === 'Sponsored' || t === 'Gesponsert') && el.closest) { const box = el.closest('[data-hveid], [jscontroller]'); if (box) boxes.add(box) }
  }
  const offers = []
  const seen = new Set()
  for (const box of boxes) {
    const shopping = !!(box.matches && box.matches('.pla-unit, [data-pla-slot-pos]')) || !!box.querySelector('.pla-unit')
    for (const a of box.querySelectorAll('a[href]')) {
      const host = hostOf(a.getAttribute('href') || '')
      if (!host || seen.has(host) || host.length > 60) continue
      seen.add(host)
      offers.push({ id: host, name: host, price: null, sold: null, soldKind: null, reviews: null, sponsored: true, views: shopping ? 1 : 0 })
      if (offers.length >= 30) break
    }
  }
  return { blocked: false, offers, offerTotal: offers.length }
}

// TikTok Creative Center: trending hashtags in Poland with posts and views. Without a login TikTok may show the US list instead.
function readTikTok() {
  const n = (raw, suffix) => Math.round(parseFloat(String(raw).replace(',', '.')) * ({ K: 1e3, M: 1e6, B: 1e9 }[String(suffix || '').toUpperCase()] || 1))
  const text = (document.body && document.body.innerText) || ''
  const head = text.slice(0, 600)
  if (/United States|Stany Zjednoczone/i.test(head) && !/Poland|Polska/i.test(head)) {
    return { blocked: false, offers: [], offerTotal: null, error: 'TikTok showed the US list, not Poland. Log in to TikTok Creative Center in Chrome, then scan again.' }
  }
  const offers = []
  const seen = new Set()
  const re = /#([\p{L}\p{N}_]{2,60})[^#]{0,300}?([\d.,]+)\s*([KMB])?\s*(?:Posts?|Posty|Postów)[^#]{0,40}?([\d.,]+)\s*([KMB])?\s*(?:Views?|Wyświetle\w*)/gu
  for (const m of text.matchAll(re)) {
    const tag = '#' + m[1]
    if (seen.has(tag.toLowerCase())) continue
    seen.add(tag.toLowerCase())
    offers.push({ id: tag, url: `https://www.tiktok.com/tag/${encodeURIComponent(m[1])}`, name: tag, price: null, sold: n(m[2], m[3]), soldKind: null, reviews: null, sponsored: false, views: n(m[4], m[5]) })
    if (offers.length >= 100) break
  }
  return { blocked: false, offers, offerTotal: null, error: offers.length ? null : 'No hashtags could be read. Log in to TikTok Creative Center in Chrome.' }
}

// TikTok Commercial Content Library (EU ads, public under the Digital Services Act). Self-contained, runs in the page.
// If TikTok shows its puzzle check, the scanner stops for TikTok only and asks you to solve it yourself in Chrome: it never solves it.
async function readTikTokAds(keyword) {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  const bodyText = () => (document.body && document.body.innerText) || ''
  const puzzle = () => /Select \d+ objects|Verify to continue|Drag the slider|captcha|Przeciągnij suwak|Wybierz \d+ obiekty/i.test(bodyText()) || !!document.querySelector('[class*="captcha"], #captcha-verify-image, iframe[src*="captcha"]')
  const needs = { blocked: false, needsYou: true, offers: [], offerTotal: null, error: 'TikTok asked for a puzzle check. Open library.tiktok.com/ads in Chrome, solve it yourself, then press Retry.' }
  if (puzzle()) return needs
  // If the address did not carry the search word, type it into the search box like a person would.
  const input = [...document.querySelectorAll('input')].find((i) => /keyword|advertiser|słowo|reklamodawc/i.test(i.placeholder || ''))
  if (input && input.value.trim().toLowerCase() !== keyword.toLowerCase()) {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    setter.call(input, keyword)
    input.dispatchEvent(new Event('input', { bubbles: true }))
    const btn = [...document.querySelectorAll('button')].find((b) => /^(Search|Szukaj)$/i.test((b.innerText || '').trim()))
    if (btn) btn.click(); else input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await wait(6000)
    if (puzzle()) return needs
  }
  // TikTok shows about 12 ads, then a "View more" button: press it a few times (with pauses) to read up to about 60.
  const adCount = () => new Set([...document.querySelectorAll('a[href*="detail"]')].map((x) => x.getAttribute('href'))).size
  for (let i = 0, still = 0, last = adCount(); i < 5 && last < 60 && still < 2; i++) {
    const more = [...document.querySelectorAll('button, div[role="button"]')].find((b) => /^(View more|Load more|Zobacz więcej|Pokaż więcej|Wczytaj więcej)$/i.test((b.innerText || '').trim()))
    if (more) more.click(); else window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' })
    await wait(3000 + Math.random() * 1000)
    if (puzzle()) break
    const n = adCount(); still = n === last ? still + 1 : 0; last = n
  }
  const text = bodyText()
  const tm = text.match(/(?:Total ads|Łączna liczba reklam|Liczba reklam)\s*:?\s*([\d\s,.\u00a0]+)/i)
  const total = tm ? parseInt(tm[1].replace(/[^\d]/g, ''), 10) : null
  const offers = []
  const seen = new Set()
  for (const a of document.querySelectorAll('a[href*="detail"]')) {
    const m = (a.getAttribute('href') || '').match(/(?:ad_id=|detail\/?\??(?:.*?id=)?)(\d{8,})/)
    if (!m || seen.has(m[1])) continue
    seen.add(m[1])
    const card = a.closest('[class*="card"], li, article') || a
    const lines = (card.innerText || '').split('\n').map((l) => l.trim()).filter(Boolean)
    const firstShown = (card.innerText || '').match(/(?:First shown|Pierwsze wyświetlenie)[^\d]*(\d{1,2})\/(\d{1,2})\/(\d{4})/i)
    const started = firstShown ? `${firstShown[3]}-${firstShown[1].padStart(2, '0')}-${firstShown[2].padStart(2, '0')}` : null
    const days = started ? Math.max(0, Math.round((Date.now() - Date.parse(started)) / 86400000)) : null
    // The card starts with labels such as "Ad", then the advertiser. Take the line after an "Advertiser" label when there is
    // one, else the first line that is not a label, a date or a number.
    const label = /^(ad|ads|reklama|sponsored|sponsorowane|advertiser|reklamodawca|ad id.*|id reklamy.*|first shown.*|last shown.*|pierwsze wyświetlenie.*|ostatnie wyświetlenie.*|unique users.*|unikalni użytkownicy.*|target audience.*|view details|zobacz szczegóły|\d[\d\s\/.,:kmb-]*)$/i
    const ai = lines.findIndex((l) => /^(advertiser|reklamodawca)\s*:?$/i.test(l))
    const inline = lines.map((l) => l.match(/^(?:advertiser|reklamodawca)\s*:\s*(.+)$/i)).find(Boolean)
    const name = (inline ? inline[1] : ai >= 0 && lines[ai + 1] ? lines[ai + 1] : lines.find((l) => !label.test(l)) || '').trim()
    const words = lines.filter((l) => !label.test(l) && l !== name).join(' ').slice(0, 300)
    offers.push({ id: m[1], url: `https://library.tiktok.com/ads/detail/?ad_id=${m[1]}`, name: name.slice(0, 120), price: null, sold: days, soldKind: null, reviews: null, sponsored: true, started, text: words })
    if (offers.length >= 60) break
  }
  if (total === null && !offers.length && /No ads|Brak reklam|Total ads:\s*0/i.test(text)) return { blocked: false, offers: [], offerTotal: 0 }
  return { blocked: false, offers, offerTotal: Number.isFinite(total) ? total : null, error: total === null && !offers.length ? 'The TikTok ad library page could not be read' : undefined }
}

// Google results limited to the Polish forums and Reddit: the threads people open about a product, with Google's snippet.
function readForums(sites = ['elektroda.pl', 'wykop.pl', 'reddit.com']) {
  const text = (document.body && document.body.innerText) || ''
  if (/\/sorry\//.test(location.pathname) || /unusual traffic|nietypowy ruch|ungewöhnlichen Datenverkehr|captcha/i.test(text.slice(0, 4000))) return { blocked: true, reason: 'Google check page', offers: [], offerTotal: null }
  if (/consent\.google/.test(location.hostname) || /Zanim przejdziesz do Google|Before you continue to Google|Bevor Sie zu Google weitergehen/i.test(text.slice(0, 2000))) {
    return { blocked: false, needsYou: true, offers: [], offerTotal: null, error: 'Google shows its cookie banner. Open Google (google.pl or google.de) in Chrome, choose an option yourself, then press Retry.' }
  }
  const hash = (s) => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0; return h.toString(36) }
  const offers = []
  const seen = new Set()
  for (const h3 of document.querySelectorAll('#search a h3, #rso a h3')) {
    const a = h3.closest('a')
    const href = a && a.href
    const siteRe = new RegExp(`^https://([a-z0-9-]+\\.)*(${sites.map((x) => x.replace(/\./g, '\\.')).join('|')})/`, 'i')
    if (!href || !siteRe.test(href) || seen.has(href)) continue
    seen.add(href)
    const block = a.closest('[data-hveid], .g, .MjjYud') || a.parentElement
    const snip = block ? ([...block.querySelectorAll('.VwiC3b, [data-sncf], [style*="-webkit-line-clamp"]')].map((x) => x.innerText).join(' ') || '') : ''
    const site = new URL(href).hostname.replace(/^www\./, '')
    const date = (snip.match(/(\d{1,2})\s+(sty|lut|mar|kwi|maj|cze|lip|sie|wrz|paź|lis|gru)[a-ząćęłńóśźż]*\s+(\d{4})/i) || snip.match(/(\d{1,2})\.\s?(Jan|Feb|März|Apr|Mai|Jun|Jul|Aug|Sep|Okt|Nov|Dez)[a-zä]*\.?\s+(\d{4})/i) || snip.match(/\b\d{1,2}\.\d{1,2}\.\d{4}\b/) || [])[0] || null
    offers.push({ id: hash(href), name: h3.innerText.trim().slice(0, 120), url: href, text: snip.replace(/\s+/g, ' ').trim().slice(0, 300), site, when: date, price: null, sold: null, sponsored: false })
    if (offers.length >= 30) break
  }
  return { blocked: false, offers, offerTotal: offers.length }
}

// Ceneo search (or the category it redirects to): each product's lowest price, how many shops sell it, its rating and reviews,
// and Ceneo's "bought recently" count, the closest thing to sales Ceneo shows.
function readCeneo() {
  const text = (document.body && document.body.innerText) || ''
  if (/\/Captcha\//i.test(location.pathname) || /captcha/i.test(location.href)) return { blocked: false, needsYou: true, offers: [], offerTotal: null, error: 'Ceneo asked for a check. Open ceneo.pl in Chrome, complete it yourself, then press Retry.' }
  const num = (s) => { const m = String(s || '').replace(/\s/g, '').replace(',', '.').match(/\d+(\.\d+)?/); return m ? Number(m[0]) : null }
  const offers = []
  for (const row of document.querySelectorAll('.cat-prod-row[data-productid], .cat-prod-box[data-productid]')) {
    const id = row.getAttribute('data-productid')
    if (!id || offers.some((o) => o.id === id)) continue
    const t = row.innerText || ''
    const name = (row.querySelector('.cat-prod-row__name, .cat-prod-box__name, strong a, a[href^="/"] span') || {}).innerText || row.getAttribute('data-productname') || ''
    const reviews = (t.match(/(\d[\d\s]*)\s+opini/i) || [])[1]
    const shops = (t.match(/w\s+(\d+)\s+sklep/i) || [])[1]
    const rating = num((row.getAttribute('data-seorating') || '').split('/')[0]) || num((t.match(/(\d[,.]\d)\s*\/\s*5/) || [])[1])
    const img = row.querySelector('img')
    offers.push({
      id, name: name.trim().slice(0, 120), url: `https://www.ceneo.pl/${id}`, image: img && img.src && /^https:/.test(img.src) ? img.src : null,
      price: num(row.getAttribute('data-productminprice')), sold: num(row.getAttribute('data-productrecentlypurchased')), soldKind: 'recent',
      reviews: reviews ? num(reviews) : null, rating: rating && rating <= 5 ? rating : null, shops: shops ? Number(shops) : null, brand: row.getAttribute('data-brand') || null, sponsored: row.getAttribute('data-isbidding') === '1',
    })
    if (offers.length >= 60) break
  }
  if (!offers.length && /Nie znaleźliśmy|Brak wyników|0 produktów/i.test(text)) return { blocked: false, offers: [], offerTotal: 0 }
  return { blocked: false, offers, offerTotal: null, error: offers.length ? undefined : 'The Ceneo page could not be read' }
}

// Google Trends: 5 years of weekly search interest in Poland for one keyword, asked from the Trends page in your own browser
// (same calls the page itself makes). Returns the points; acezilla's server turns them into the weekly series.
async function readTrends(keyword, geo = 'PL', hl = 'pl') {
  const sleepIn = (ms) => new Promise((r) => setTimeout(r, ms))
  const text = (document.body && document.body.innerText) || ''
  if (location.hostname.startsWith('consent.') || location.pathname.startsWith('/sorry') || /unusual traffic|nietypowy ruch|ungewöhnlichen Datenverkehr/i.test(text)) {
    return { blocked: false, needsYou: true, offers: [], offerTotal: null, error: 'Google Trends needs you: accept or solve the check in the open tab, then press Continue' }
  }
  const json = (t) => JSON.parse(t.slice(t.indexOf('{')))
  const req = JSON.stringify({ comparisonItem: [{ keyword, geo, time: 'today 5-y' }], category: 0, property: '' })
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const ex = await fetch(`/trends/api/explore?hl=${hl}&tz=-60&req=${encodeURIComponent(req)}`, { credentials: 'include' })
      if (ex.status === 429) { await sleepIn(5000 + attempt * 5000); continue }
      if (!ex.ok) return { blocked: false, offers: [], offerTotal: null, error: `Google Trends answered ${ex.status}` }
      const w = (json(await ex.text()).widgets || []).find((x) => x.id === 'TIMESERIES')
      if (!w) return { blocked: false, offers: [], offerTotal: 0, trend: [] }
      const d = await fetch(`/trends/api/widgetdata/multiline?hl=${hl}&tz=-60&req=${encodeURIComponent(JSON.stringify(w.request))}&token=${encodeURIComponent(w.token)}`, { credentials: 'include' })
      if (d.status === 429) { await sleepIn(5000 + attempt * 5000); continue }
      if (!d.ok) return { blocked: false, offers: [], offerTotal: null, error: `Google Trends answered ${d.status}` }
      const rows = ((json(await d.text()).default || {}).timelineData || []).slice(0, 400)
      const trend = rows.map((r) => ({ time: String(r.time), value: [Array.isArray(r.value) ? r.value[0] : null], isPartial: r.isPartial === true }))
      return { blocked: false, offers: [], offerTotal: trend.length, trend }
    } catch (e) { await sleepIn(3000) }
  }
  return { blocked: false, offers: [], offerTotal: null, error: 'Google Trends kept saying it is busy; press Retry in a few minutes' }
}
