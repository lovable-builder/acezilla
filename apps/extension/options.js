const $ = (id) => document.getElementById(id)
const out = (t) => { $('out').textContent = t }
chrome.storage.local.get(['baseUrl', 'token', 'lastStatus'], (s) => {
  $('base').value = s.baseUrl || 'https://acezilla.vercel.app'
  $('tok').value = s.token || ''
  if (s.lastStatus) out(`${s.lastStatus.text} (${new Date(s.lastStatus.at).toLocaleString()})`)
})
$('save').onclick = () => {
  const baseUrl = $('base').value.trim().replace(/\/$/, '')
  if (!/^https:\/\//.test(baseUrl)) return out('The address must start with https://')
  chrome.storage.local.set({ baseUrl, token: $('tok').value.trim() }, () => out('Saved'))
}
$('test').onclick = async () => {
  try {
    const base = $('base').value.trim().replace(/\/$/, '')
    const res = await fetch(`${base}/api/ingest/scan-requests?peek=1`, { headers: { Authorization: `Bearer ${$('tok').value.trim()}` } })
    if (res.status === 401) return out('The token was not accepted')
    const j = await res.json()
    out(`Connected. ${j.waiting} search${j.waiting === 1 ? '' : 'es'} waiting.`)
  } catch (e) { out('Could not reach acezilla: ' + e.message) }
}
$('now').onclick = () => { out('Checking…'); chrome.runtime.sendMessage({ type: 'POLL_NOW' }, () => setTimeout(() => chrome.storage.local.get('lastStatus', (s) => s.lastStatus && out(s.lastStatus.text)), 1500)) }
