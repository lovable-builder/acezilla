// Runs on the acezilla site only. It lets the open page wake the scanner at once (instead of waiting for the next check)
// and shows the page what the scanner is doing right now. It reads and sends nothing else.
(() => {
  const VERSION = chrome.runtime.getManifest().version
  const tell = (extra) => window.postMessage({ source: 'acezilla-scanner', version: VERSION, ...extra }, window.location.origin)
  const share = () => chrome.storage.local.get(['lastStatus', 'current', 'cooldownUntil'], (s) => tell({ type: 'status', status: s.lastStatus || null, current: s.current || null, cooldownUntil: s.cooldownUntil || null }))
  window.addEventListener('message', (e) => {
    if (e.source !== window || !e.data || e.data.source !== 'acezilla') return
    if (e.data.type === 'scan-now') chrome.runtime.sendMessage({ type: 'POLL_NOW' }, () => void chrome.runtime.lastError)
    if (e.data.type === 'hello') share()
    if (e.data.type === 'hand-back') chrome.runtime.sendMessage({ type: 'HAND_BACK' }, () => void chrome.runtime.lastError)
  })
  chrome.storage.onChanged.addListener((c) => { if (c.lastStatus || c.current || c.cooldownUntil) share() })
  tell({ type: 'ready' })
  share()
})()
