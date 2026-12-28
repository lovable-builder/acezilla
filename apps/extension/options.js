const $ = (id) => document.getElementById(id)
const DEFAULT_BASE = 'https://acezilla.pl'
const out = (t) => { $('out').textContent = t || '' }

// Opened as the options page (a full tab) rather than the toolbar popup: centre the card.
try { chrome.tabs.getCurrent((tab) => { if (tab) document.body.classList.add('page') }) } catch { /* popup */ }
$('ver').textContent = 'v' + chrome.runtime.getManifest().version

const ago = (at) => {
  const s = Math.round((Date.now() - at) / 1000)
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.round(s / 60)} min ago`
  if (s < 86400) return `${Math.round(s / 3600)} h ago`
  return new Date(at).toLocaleString()
}

/** One status line, coloured by what it means: working, needs you, error or all good. */
function showStatus(kind, title, text, at) {
  $('dot').className = 'dot ' + (kind || '')
  $('sTitle').textContent = title
  $('sText').textContent = text || ''
  $('sTime').textContent = at ? ago(at) : ''
}
function fromLast(last) {
  if (!last) return false
  const t = last.text || ''
  const kind = /yourself|press retry|press continue|needs you|captcha|puzzle|check\b/i.test(t) ? 'warn'
    : /could not|not accepted|error|failed|blocked|stopp?ed/i.test(t) ? 'err' : 'ok'
  showStatus(kind, kind === 'warn' ? 'A site needs you' : kind === 'err' ? 'Something went wrong' : 'Scanner is running', t, last.at)
  return true
}

chrome.storage.local.get(['baseUrl', 'token', 'lastStatus'], (s) => {
  const base = s.baseUrl || DEFAULT_BASE
  $('base').value = base
  $('tok').value = s.token || ''
  $('open').href = base + '/trends/explore'
  if (!s.token) { $('settings').open = true; return }
  if (!fromLast(s.lastStatus)) showStatus('ok', 'Connected', 'Waiting for your next search in Market research.')
})

$('save').onclick = () => {
  const baseUrl = $('base').value.trim().replace(/\/$/, '')
  if (!/^https:\/\//.test(baseUrl)) return out('The address must start with https://')
  chrome.storage.local.set({ baseUrl, token: $('tok').value.trim() }, () => { out('Saved.'); $('open').href = baseUrl + '/trends/explore'; $('test').click() })
}

$('test').onclick = async () => {
  const btn = $('test'); btn.disabled = true
  showStatus('busy', 'Testing…', 'Talking to acezilla.')
  try {
    const base = $('base').value.trim().replace(/\/$/, '')
    const res = await fetch(`${base}/api/ingest/scan-requests?peek=1`, { headers: { Authorization: `Bearer ${$('tok').value.trim()}` } })
    if (res.status === 401) { showStatus('err', 'Token not accepted', 'Make a new token in acezilla › Setup › Scanner and paste it in Connection settings.'); $('settings').open = true; return }
    const j = await res.json()
    showStatus('ok', 'Connected', `${j.waiting} search${j.waiting === 1 ? '' : 'es'} waiting.`, Date.now())
  } catch (e) {
    showStatus('err', 'Could not reach acezilla', e.message)
  } finally { btn.disabled = false }
}

$('now').onclick = () => {
  const btn = $('now'); btn.disabled = true
  showStatus('busy', 'Checking…', 'Looking for waiting searches.')
  chrome.runtime.sendMessage({ type: 'POLL_NOW' }, () => setTimeout(() => {
    chrome.storage.local.get('lastStatus', (s) => { if (!fromLast(s.lastStatus)) showStatus('ok', 'Up to date', 'No searches waiting.'); btn.disabled = false })
  }, 1500))
}

// Landing pages can be on any shop: the optional "https://*/*" permission, asked for only when you press the button.
const ALL_SITES = { origins: ['https://*/*'] }
function landingState() { chrome.permissions.contains(ALL_SITES, (ok) => { $('allowLanding').textContent = ok ? 'Landing pages allowed ✓' : 'Allow landing pages'; $('allowLanding').disabled = ok }) }
landingState()
$('allowLanding').onclick = () => chrome.permissions.request(ALL_SITES, (ok) => { out(ok ? 'Landing pages can now be read. Press Retry on the waiting one in acezilla.' : 'Not allowed. The ad itself is still read; only its landing page is skipped.'); landingState() })
