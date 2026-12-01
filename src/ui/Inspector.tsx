// Colonne de droite : réglages du calque sélectionné dans la liste des
// calques (effet, groupe ou média), sinon du son sélectionné dans la timeline,
// sinon du canevas.

import { findLayer } from '../document/ops'
import { LayerProperties } from './LayerProperties'
import { SoundPanel } from './SoundPanel'
import { CanvasPanel } from './SourcePanel'
import { useProject, useSession } from './services'

export function Inspector() {
  const activeId = useSession((s) => s.activeLayerId)
  const layer = useProject((p) => (activeId ? findLayer(p.layers, activeId) : undefined))
  const sound = useSession((s) => s.selectedSound)
  return (
    <div className="inspector-scroll">
      {layer ? <LayerProperties key={layer.id} layer={layer} /> : sound ? <SoundPanel key={sound} id={sound} /> : <CanvasPanel />}
    </div>
  )
}
