// Runs on the acezilla site only. It lets the open page wake the scanner at once (instead of waiting for the next check)
// and shows the page what the scanner is doing right now. It reads and sends nothing else.
(() => {
  const VERSION = chrome.runtime.getManifest().version
  const tell = (extra) => window.postMessage({ source: 'acezilla-scanner', version: VERSION, ...extra }, window.location.origin)
  // After the scanner is reloaded or updated, this old copy in an already open tab can no longer reach it: stop quietly.
  // Chrome can still report an id for a moment after a reload and then reject the call: catch both the throw and the
  // rejected promise, and stop for good after the first one.
  let dead = false
  const alive = () => { try { return !!chrome.runtime?.id } catch { return false } }
  const send = (type) => { if (dead || !alive()) return; try { chrome.runtime.sendMessage({ type }, () => void chrome.runtime.lastError) } catch { /* scanner was reloaded */ } }
  const share = () => {
    if (dead || !alive()) return
    try {
      chrome.storage.local.get(['lastStatus', 'current', 'cooldownUntil'])
        .then((s) => tell({ type: 'status', status: s.lastStatus || null, current: s.current || null, cooldownUntil: s.cooldownUntil || null }))
        .catch(() => { dead = true })
    } catch { dead = true }
  }
  window.addEventListener('message', (e) => {
    if (e.source !== window || !e.data || e.data.source !== 'acezilla') return
    if (e.data.type === 'scan-now') send('POLL_NOW')
    if (e.data.type === 'hello') { try { share() } catch { /* scanner was reloaded */ } }
    if (e.data.type === 'hand-back') send('HAND_BACK')
  })
  chrome.storage.onChanged.addListener((c) => { if (c.lastStatus || c.current || c.cooldownUntil) try { share() } catch { /* scanner was reloaded */ } })
  tell({ type: 'ready' })
  share()
})()
