// Racine de composition : crée la plateforme, les stores, le média, le moteur
// et les actions, puis monte l'UI. Seul module qui connaît tout le monde.

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

import type { SessionStore } from '../document/session'
import { createPlatform, type Platform } from '../platform'
import { App } from '../ui/App'
import type { WorkspaceApi } from '../ui/services'
import { effectRegistry } from '../effects/registry'
import { checkShaders } from '../engine/selfcheck'
import { createWorkspace } from './workspace'

/**
 * Diagnostic : toute erreur du front (non interceptée, console.error/warn) et
 * tout message d'état est recopié dans le terminal de `tauri dev` ; les erreurs
 * s'affichent aussi dans la barre d'état.
 */
function installDiagnostics(platform: Platform, session: () => SessionStore) {
  const text = (args: unknown[]) =>
    args.map((a) => (a instanceof Error ? `${a.message}\n${a.stack ?? ''}` : typeof a === 'string' ? a : safeJson(a))).join(' ')
  for (const level of ['error', 'warn'] as const) {
    const original = console[level].bind(console)
    console[level] = (...args: unknown[]) => {
      original(...args)
      platform.log(level, text(args))
    }
  }
  window.addEventListener('error', (e) => {
    platform.log('error', `${e.message} (${e.filename}:${e.lineno})`)
    session().setStatus(`Erreur : ${e.message}`, 'error')
  })
  window.addEventListener('unhandledrejection', (e) => {
    const msg = e.reason instanceof Error ? e.reason.message : String(e.reason)
    platform.log('error', `promesse rejetée : ${text([e.reason])}`)
    session().setStatus(`Erreur : ${msg}`, 'error')
  })
  platform.log('info', `front démarré (${navigator.userAgent})`)
}

/** Recopie les messages d'état d'un onglet dans le journal. */
function logStatus(platform: Platform, session: SessionStore): () => void {
  let last = ''
  return session.subscribe((s) => {
    const t = s.status ? `${s.status.kind}: ${s.status.text}` : ''
    if (t && t !== last) platform.log(s.status!.kind === 'error' ? 'error' : 'info', t)
    last = t
  })
}

function safeJson(v: unknown): string {
  try {
    return JSON.stringify(v)
  } catch {
    return String(v)
  }
}

function boot(): WorkspaceApi {
  const platform = createPlatform()
  const ws = createWorkspace(platform, ({ session }) => logStatus(platform, session))
  installDiagnostics(platform, () => ws.active().session)
  // Fichiers déposés : calques du projet ouvert (sur confirmation), sinon un onglet par fichier.
  platform.onFileDrop((paths) => void ws.dropPaths(paths))
  // Double-clic sur un .pmx, « Ouvrir avec » sur une image ou une vidéo : un onglet par fichier.
  platform.onOpenRequest((paths) => void ws.openPaths(paths))
  // Fermer (croix, Alt+F4, ⌘Q) : proposer d'enregistrer les projets modifiés.
  platform.window.onQuitRequest(() => ws.guardQuit())
  // Copies de secours d'un lancement qui s'est mal terminé (plantage, coupure).
  void ws.recover().catch((e) => platform.log('error', `récupération : ${String(e)}`))
  // Dev : tous les shaders d'effets compilés au lancement (au repos), erreurs dans le journal et en bas.
  if (import.meta.env.DEV)
    setTimeout(
      () =>
        void checkShaders(effectRegistry.list()).then((problems) => {
          for (const p of problems) platform.log('error', `shader ${p.effect} (passe ${p.pass}) :\n${p.log}`)
          if (problems.length) ws.active().session.setStatus(`Shader en erreur : ${[...new Set(problems.map((p) => p.effect))].join(', ')}`, 'error')
          else platform.log('info', `shaders : ${effectRegistry.list().length} effets compilés sans erreur`)
        }),
      1500,
    )
  // Accès console pour le debug (window.cfx.active().store.get(), etc.).
  if (import.meta.env.DEV) (window as unknown as { cfx: unknown }).cfx = ws
  return ws.api
}

const root = createRoot(document.getElementById('root')!)
try {
  const workspace = boot()
  root.render(
    <StrictMode>
      <App workspace={workspace} />
    </StrictMode>,
  )
} catch (e) {
  root.render(<pre style={{ padding: 20, color: '#f88' }}>{String(e instanceof Error ? e.message : e)}</pre>)
}
