// Colonne de droite : réglages du calque sélectionné dans la liste des
// calques (effet, groupe ou média), ou du canevas quand aucun ne l'est.

import { findLayer } from '../document/ops'
import { LayerProperties } from './LayerProperties'
import { CanvasPanel } from './SourcePanel'
import { useProject, useSession } from './services'

export function Inspector() {
  const activeId = useSession((s) => s.activeLayerId)
  const layer = useProject((p) => (activeId ? findLayer(p.layers, activeId) : undefined))
  return <div className="inspector-scroll">{layer ? <LayerProperties key={layer.id} layer={layer} /> : <CanvasPanel />}</div>
}
