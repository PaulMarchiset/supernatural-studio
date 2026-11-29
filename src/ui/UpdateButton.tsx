// Mise à jour : vérifiée une fois au lancement (GitHub Releases). S'il y en a
// une, un petit carré « ↓ 0.9.1 » apparaît dans la barre de titre ; un clic
// demande confirmation, télécharge, installe et relance l'app.

import { useEffect, useState } from 'react'

import type { UpdateInfo } from '../platform/types'
import { Icon } from './icons'
import { useServices } from './services'

// Une seule vérification par lancement, partagée par les onglets.
let pending: Promise<UpdateInfo | null> | null = null

export function UpdateButton() {
  const { platform, session, workspace } = useServices()
  const [update, setUpdate] = useState<UpdateInfo | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let alive = true
    pending ??= platform.updates.check().catch((e) => {
      platform.log('warn', `mise à jour : vérification impossible (${e})`)
      return null
    })
    void pending.then((u) => alive && setUpdate(u))
    return () => {
      alive = false
    }
  }, [platform])

  if (!update) return null

  const install = async () => {
    const dirty = workspace.tabs().some((t) => t.dirty)
    const ok = await platform.confirm({
      title: 'Mise à jour',
      message: `Installer la version ${update.version} ? L'app va redémarrer${dirty ? ' : les modifications non enregistrées seront perdues.' : '.'}`,
      ok: 'Installer',
      cancel: 'Plus tard',
    })
    if (!ok) return
    setBusy(true)
    try {
      await update.install((done, total) =>
        session.setStatus(total ? `Mise à jour : ${Math.round((done / total) * 100)} %` : 'Mise à jour…', 'busy'),
      )
    } catch (e) {
      session.setStatus(`Mise à jour impossible : ${e instanceof Error ? e.message : String(e)}`, 'error')
      setBusy(false)
    }
  }

  return (
    <button className="tb-update" disabled={busy} title={`Mise à jour ${update.version} disponible`} onClick={() => void install()}>
      <Icon name="download" size={14} />
      <span>{update.version}</span>
    </button>
  )
}
