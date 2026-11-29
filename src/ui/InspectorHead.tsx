// En-tête du panneau de réglages : nom (renommable), type, action à droite.

import type { ReactNode } from 'react'

export function InspectorHead({ name, kind, onRename, trailing }: { name: string; kind: string; onRename?: (n: string) => void; trailing?: ReactNode }) {
  return (
    <header className="panel-bar insp-bar">
      {onRename ? (
        <input
          className="insp-name"
          key={name}
          defaultValue={name}
          spellCheck={false}
          onBlur={(e) => e.target.value && e.target.value !== name && onRename(e.target.value)}
          onKeyDown={(e) => (e.key === 'Enter' || e.key === 'Escape') && (e.target as HTMLInputElement).blur()}
        />
      ) : (
        <span className="insp-name">{name}</span>
      )}
      {kind && kind !== name ? <span className="insp-kind">{kind}</span> : null}
      {trailing}
    </header>
  )
}
