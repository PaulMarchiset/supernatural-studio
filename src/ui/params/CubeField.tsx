// Paramètre asset avec import .cube : bouton qui charge une LUT 3D (Adobe /
// Resolve) dans les assets du projet, nom du fichier affiché, ✕ pour l'ôter.

import { useState } from 'react'

import { lutToAsset, parseCube } from '../../document/lut'
import { upsertAsset } from '../../document/ops'
import { Icon } from '../icons'
import { useProject, useServices } from '../services'

export function CubeField({ value, onChange }: { value: string | null; onChange: (id: string | null) => void }) {
  const { platform, store } = useServices()
  const asset = useProject((p) => (value ? p.assets[value] : undefined))
  const [error, setError] = useState<string | null>(null)

  const load = async () => {
    try {
      const path = await platform.pickOpenFile({ title: 'Charger une LUT', filters: [{ name: 'LUT 3D', extensions: ['cube'] }] })
      if (!path) return
      const name = path.split(/[\\/]/).pop() ?? 'LUT'
      const lut = lutToAsset(parseCube(await platform.readText(path)), name.replace(/\.cube$/i, ''))
      store.apply('Charger une LUT', (p) => upsertAsset(p, lut))
      onChange(lut.id)
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  return (
    <div className="cube-field">
      <button className="color-btn" title={error ?? 'Charger un fichier .cube'} onClick={() => void load()}>
        <span className="hex-label">{error ? 'Erreur' : (asset?.name ?? (asset ? 'LUT' : '.cube'))}</span>
      </button>
      {value ? (
        <button className="icon-btn tiny" title="Retirer la LUT" onClick={() => onChange(null)}>
          <Icon name="x" size={14} />
        </button>
      ) : null}
    </div>
  )
}
