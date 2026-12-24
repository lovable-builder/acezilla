// acezilla Allegro scanner. Every few minutes it asks acezilla whether any searches are waiting.
// For each one it opens the Allegro search in a background tab of THIS browser, reads the result cards, and sends them back.
// It is deliberately slow and stops at the first sign of a block.

const POLL_MIN = 5
const GAP_MS = [20000, 45000] // pause between two searches
const COOLDOWN_MS = 30 * 60 * 1000 // after any block signal
const DAY_CAP = 40
const TAB_TIMEOUT_MS = 45000
const NAMES = { allegro: 'Allegro', amazon: 'Amazon.pl', aliexpress: 'AliExpress' }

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
  if (msg && msg.type === 'POLL_NOW') { poll().then(() => send({ ok: true })); return true }
})

let running = false

async function api(path, init) {
  const { baseUrl, token } = await get(['baseUrl', 'token'])
  if (!baseUrl || !token) throw new Error('Set the address and token in the extension options')
  const res = await fetch(baseUrl.replace(/\/$/, '') + path, { ...init, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } })
  if (!res.ok) throw new Error(`acezilla answered ${res.status}`)
  return res.json()
}

async function status(text) { await set({ lastStatus: { text, at: Date.now() } }) }

async function poll() {
  if (running) return
  running = true
  try {
    const st = await get(['cooldownUntil', 'day'])
    if (st.cooldownUntil && st.cooldownUntil > Date.now()) return status(`Paused after a block signal until ${new Date(st.cooldownUntil).toLocaleTimeString()}`)
    const today = new Date().toISOString().slice(0, 10)
    let day = st.day && st.day.date === today ? st.day : { date: today, count: 0 }
    const { requests } = await api('/api/ingest/scan-requests')
    if (!requests.length) return status('Nothing waiting')
    // The server hands out three at a time: come back soon for the rest instead of waiting for the next 5-minute tick.
    if (requests.length >= 3) chrome.alarms.create('again', { when: Date.now() + 60000 })
    for (let i = 0; i < requests.length; i++) {
      const r = requests[i]
      if (day.count >= DAY_CAP) { await report(r.id, false, 'Daily limit reached, try tomorrow'); continue }
      if (i > 0) await sleep(rand(GAP_MS))
      day.count++
      await set({ day })
      const out = await scan(r.keyword, r.marketplace)
      if (out.blocked) {
        await report(r.id, false, `${NAMES[r.marketplace] || 'Allegro'} asked for a check (${out.reason}). Scanner paused for 30 minutes.`)
        await set({ cooldownUntil: Date.now() + COOLDOWN_MS })
        return status('Blocked: paused for 30 minutes')
      }
      if (!out.offers.length) { await report(r.id, false, 'No offers could be read from the page'); continue }
      await api('/api/ingest/scan-result', { method: 'POST', body: JSON.stringify({ requestId: r.id, ok: true, offerTotal: out.offerTotal, offers: out.offers }) })
      await status(`Scanned "${r.keyword}" on ${NAMES[r.marketplace] || 'Allegro'}: ${out.offers.length} offers`)
    }
  } catch (e) {
    await status(`Error: ${e && e.message ? e.message : e}`)
  } finally { running = false }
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

async function scan(keyword, marketplace) {
  const amazon = marketplace === 'amazon'
  const ali = marketplace === 'aliexpress'
  const aliSlug = keyword.trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '')
  const url = amazon ? `https://www.amazon.pl/s?k=${encodeURIComponent(keyword)}`
    : ali ? `https://pl.aliexpress.com/w/wholesale-${encodeURIComponent(aliSlug)}.html?shipFromCountry=PL` // only offers shipped from Poland: what a Polish buyer competes with
    : `https://allegro.pl/listing?string=${encodeURIComponent(keyword)}`
  const tab = await chrome.tabs.create({ url, active: false })
  try {
    const loaded = await waitForLoad(tab.id)
    if (!loaded) return { blocked: false, offers: [], offerTotal: null }
    await sleep(3000 + Math.random() * 3000) // let the cards render like a person waiting for the page
    const [res] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: amazon ? readAmazon : ali ? readAliExpress : readListing })
    return res && res.result ? res.result : { blocked: false, offers: [], offerTotal: null }
  } catch (e) {
    return { blocked: false, offers: [], offerTotal: null }
  } finally {
    try { await chrome.tabs.remove(tab.id) } catch (_e) { /* already closed */ }
  }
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
  const offerId = (card) => {
    for (const a of card.querySelectorAll('a[href]')) {
      let h = a.getAttribute('href') || ''
      try { h = decodeURIComponent(decodeURIComponent(h)) } catch (_e) { try { h = decodeURIComponent(h) } catch (_e2) { /* keep raw */ } }
      const m = h.match(/\/(?:oferta|produkt)\/[^\s&?"]*?-(\d{8,})/) || h.match(/(?:offerId|offer_id|offer|id)=(\d{8,})/) || h.match(/(\d{9,})/)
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
    const priceM = t.match(/PLN\s*(\d{1,3}(?:[\s\u00a0\u202f]\d{3})*(?:[,.]\d{2}))/i) || t.match(/(\d{1,3}(?:[\s\u00a0\u202f]\d{3})*(?:[,.]\d{2}))\s*zł/i)
    const soldM = t.match(/Sprzedano\s+([\d\s\u00a0,.]+(?:\s*tys\.?)?)\s*szt/i)
      || t.match(/(\d[\d\s\u00a0]*)\s*(?:osób|osoby|osoba|people|persons?)\s*(?:ostatnio\s*)?(?:recently\s*)?(?:kupi|purchased|bought)/i)
    let sold = null
    let soldKind = null
    if (soldM) { soldKind = /Sprzedano/i.test(soldM[0]) ? 'total' : 'recent'; const raw = soldM[1]; sold = /tys/i.test(soldM[0]) ? Math.round(num(raw) * 1000) : parseInt(raw.replace(/[\s\u00a0,.]/g, ''), 10) }
    const revM = t.match(/\((\d{1,6})\)/) || t.match(/(\d{1,6})\s*(?:opini[ai]|recenzj[ai]|reviews?|ratings?)/i)
    offers.push({
      id, name, price: priceM ? num(priceM[1]) : null, sold: Number.isFinite(sold) ? sold : null, soldKind: Number.isFinite(sold) ? soldKind : null,
      reviews: revM ? parseInt(revM[1], 10) : null, sponsored: /Sponsorowane|Sponsored/i.test(t),
    })
    if (offers.length >= 48) break
  }
  return { blocked: false, offers, offerTotal: Number.isFinite(offerTotal) ? offerTotal : null }
}

// Runs inside the Amazon.pl page. Self-contained. Amazon.pl shows no "bought last month" figure, so `sold` carries the review count,
// which is a running total (kind "total"): the radar uses how fast it grows between scans.
function readAmazon() {
  const text = (document.body && document.body.innerText) || ''
  if (document.querySelector('form[action*="validateCaptcha"]') || /Enter the characters you see|Wpisz znaki, które widzisz|Przepraszamy, musimy sprawdzić|Sorry, we just need to make sure/i.test(text.slice(0, 3000))) {
    return { blocked: true, reason: 'captcha', offers: [], offerTotal: null }
  }
  const num = (s) => parseFloat(s.replace(/[\s\u00a0\u202f.]/g, '').replace(',', '.'))
  const totalM = text.match(/z\s+(?:ponad\s+)?([\d\s\u00a0]+)\s+wynik/i) || text.match(/of\s+(?:over\s+)?([\d,]+)\s+results/i)
  const offerTotal = totalM ? parseInt(totalM[1].replace(/[\s\u00a0,]/g, ''), 10) : null
  const offers = []
  for (const card of document.querySelectorAll('div[data-component-type="s-search-result"][data-asin]')) {
    const id = card.getAttribute('data-asin')
    if (!id) continue
    const whole = card.querySelector('.a-price .a-price-whole')
    const frac = card.querySelector('.a-price .a-price-fraction')
    let price = null
    if (whole) { const w = whole.textContent.replace(/[^\d]/g, ''); const f = frac ? frac.textContent.replace(/[^\d]/g, '') : '00'; price = parseFloat(w + '.' + (f || '00')) }
    const revEl = card.querySelector('a[aria-label$="ocen(y)"], a[aria-label$="ocena"], a[aria-label$="ocen"], a[aria-label$="ratings"]')
    const revNum = revEl ? parseInt((revEl.getAttribute('aria-label') || '').replace(/[^\d]/g, ''), 10) : null
    const t = (card.innerText || '').replace(/\s+/g, ' ')
    const h2 = card.querySelector('h2')
    offers.push({
      id, name: ((h2 && h2.innerText) || '').trim().slice(0, 120), price: Number.isFinite(price) ? price : null,
      sold: Number.isFinite(revNum) ? revNum : null, soldKind: Number.isFinite(revNum) ? 'total' : null,
      reviews: Number.isFinite(revNum) ? revNum : null, sponsored: /Sponsorowane|Sponsored/i.test(t),
    })
    if (offers.length >= 48) break
  }
  return { blocked: false, offers, offerTotal: Number.isFinite(offerTotal) ? offerTotal : null }
}

// Runs inside the AliExpress page. Self-contained. Each card is one link to /item/<id>.html and shows "N sprzedano" / "N sold",
// a running total of orders (kind "total"), so the radar uses how fast it grows between scans.
function readAliExpress() {
  const text = (document.body && document.body.innerText) || ''
  if (/punish|captcha|_____tmd_____/i.test(location.href) || document.querySelector('#nocaptcha, .nc_wrapper, iframe[src*="captcha"]') || /Przesuń suwak|slide to verify|Sorry, we have detected unusual traffic/i.test(text.slice(0, 3000))) {
    return { blocked: true, reason: 'slider check', offers: [], offerTotal: null }
  }
  const num = (s) => parseFloat(s.replace(/[\s\u00a0\u202f]/g, '').replace(',', '.'))
  const offers = []
  const seen = new Set()
  for (const a of document.querySelectorAll('a[href*="/item/"]')) {
    const m = (a.getAttribute('href') || '').match(/\/item\/(\d{6,})\.html/)
    if (!m || seen.has(m[1])) continue
    const t = (a.innerText || '').replace(/\s+/g, ' ')
    const soldM = t.match(/([\d\s\u00a0.,]+)\s*(tys\.?|k)?\s*\+?\s*(?:sprzedano|sprzedanych|sold)/i)
    const priceM = t.match(/(\d{1,3}(?:[\s\u00a0\u202f]\d{3})*(?:,\d{1,2})?)\s*zł/i) || t.match(/PLN\s*(\d[\d\s,.]*)/i)
    if (!soldM && !priceM) continue // a link that is not a product card
    seen.add(m[1])
    let sold = null
    if (soldM) { const base = parseInt(soldM[1].replace(/[\s\u00a0.,]/g, ''), 10); sold = soldM[2] ? Math.round(num(soldM[1]) * 1000) : base }
    const title = a.querySelector('h1, h2, h3, [title]')
    offers.push({
      id: m[1], name: (((title && (title.getAttribute('title') || title.innerText)) || t).trim()).slice(0, 120),
      price: priceM ? num(priceM[1]) : null, sold: Number.isFinite(sold) ? sold : null, soldKind: Number.isFinite(sold) ? 'total' : null,
      reviews: null, sponsored: /Reklama|\bAd\b|Sponsored/i.test(t),
    })
    if (offers.length >= 48) break
  }
  return { blocked: false, offers, offerTotal: null }
}
