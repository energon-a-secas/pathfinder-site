// ════════════════════════════════════════════════════════════
//  offline.js: Pathfinder as an installed, offline app
//
//  Registers sw.js (network first, the cache when offline) and offers the
//  browser's install prompt as Help, Install as an app once the browser
//  says it can. Installed, Pathfinder opens in its own window, works with
//  no connection, and opens .pathfinder files from the desktop
//  (site.webmanifest file_handlers, read in file-io.js).
//
//  Never on localhost or 127.0.0.1: make dev serves every file fresh, and
//  a worker in between would make that a lie for the next load. Never in
//  an embed: that is someone else's page.
// ════════════════════════════════════════════════════════════

import { ui } from './state.js'
import { showToast } from './utils.js'

const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$/

let installPrompt = null

/** Whether the browser has offered to install the app (Help shows the row then). */
export const canInstall = () => !!installPrompt

/** Show the browser's install prompt. Resolves to true when installed. */
export async function installApp() {
  const p = installPrompt
  if (!p) return false
  installPrompt = null
  try {
    await p.prompt()
    const { outcome } = await p.userChoice
    return outcome === 'accepted'
  } catch (_) { return false }
}

/** Whether this page should register the worker. */
export function offlineWanted(loc = location) {
  return 'serviceWorker' in navigator && loc.protocol === 'https:' && !LOCAL.test(loc.hostname) && !ui.embed
}

let wired = false
export function setupOffline() {
  if (wired) return
  wired = true
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installPrompt = e })
  window.addEventListener('appinstalled', () => {
    installPrompt = null
    showToast('Pathfinder is installed: open it from your apps, with or without a connection.', 'success', 3600)
  })
  if (!offlineWanted()) return
  // After the page has loaded, so the first visit is never slowed by it.
  const register = () => navigator.serviceWorker.register('sw.js', { scope: './' }).catch(() => {})
  if (document.readyState === 'complete') register()
  else window.addEventListener('load', register, { once: true })
}
