// Barre de titre maison (pas de cadre Windows) : menus Fichier / Édition /
// Calque / Affichage / Lecture, titre du document, boutons de fenêtre.
// Toute la barre sert de poignée de déplacement (data-tauri-drag-region) ;
// double-clic = agrandir / restaurer.

import { useEffect, useRef, useState, useSyncExternalStore } from 'react'

import { findMediaLayer, hasMedia, mediaLayers } from '../document/media'
import { createGroupLayer, createRegion, duplicateLayer, findLayer, groupLayer, insertLayer, moveLayer, removeLayer, setLayerProps } from '../document/ops'
import { makeView } from '../lib/view'
import { OPEN_EFFECT_PICKER, isTextEntry } from './events'
import { AboutDialog } from './AboutDialog'
import { ShortcutsDialog } from './ShortcutsDialog'
import { CanvasDialog } from './CanvasDialog'
import { ExportDialog } from './ExportDialog'
import { Icon } from './icons'
import { formatShortcut } from './shortcuts'
import { UpdateButton } from './UpdateButton'
import { useProject, useServices, useSession } from './services'

type Item = { label: string; shortcut?: string; run: () => void; disabled?: boolean; checked?: boolean } | 'sep'
interface Menu {
  label: string
  items: Item[]
}

const isTyping = () => isTextEntry()

export function TitleBar() {
  const services = useServices()
  const { actions, store, session, platform, playback, renderer, workspace } = services
  const project = useProject((p) => p)
  const activeId = useSession((s) => s.activeLayerId)
  const loop = useSession((s) => s.loop)
  const [open, setOpen] = useState<number | null>(null)
  const [exporting, setExporting] = useState(false)
  const [about, setAbout] = useState(false)
  const [help, setHelp] = useState(false)
  const [canvasDialog, setCanvasDialog] = useState<'new' | 'format' | null>(null)
  const [maximized, setMaximized] = useState(false)
  const barRef = useRef<HTMLElement>(null)
  const mac = platform.os === 'macos'

  const hasSource = hasMedia(project)
  const replaceable = findMediaLayer(project, activeId) ?? (mediaLayers(project).length === 1 ? mediaLayers(project)[0] : undefined)
  const active = activeId ? findLayer(project.layers, activeId) : undefined

  // Zoom autour du centre du viewer.
  const zoomBy = (factor: number) => {
    const el = document.querySelector('.viewer')
    const st = renderer.stats()
    if (!el || !st.fullWidth) return
    const v = makeView({
      viewWidth: el.clientWidth,
      viewHeight: el.clientHeight,
      imageWidth: st.fullWidth,
      imageHeight: st.fullHeight,
      ...session.get().view,
    })
    session.setView({ zoom: Math.min(32, Math.max(0.02, v.zoom * factor)), panX: v.panX * factor, panY: v.panY * factor, fit: false })
  }

  const deleteActive = () => {
    if (!activeId) return
    store.apply('Supprimer le calque', (p) => removeLayer(p, activeId))
    session.update({ activeLayerId: null })
  }

  const group = () => {
    if (activeId) {
      let gid = ''
      store.apply('Grouper', (p) => {
        const r = groupLayer(p, activeId)
        gid = r.groupId
        return r.project
      })
      if (gid) session.update({ activeLayerId: gid })
    } else {
      const g = createGroupLayer()
      store.apply('Nouveau groupe', (p) => insertLayer(p, g))
      session.update({ activeLayerId: g.id })
    }
  }

  const menus: Menu[] = [
    {
      label: 'Fichier',
      items: [
        { label: 'Nouveau projet…', shortcut: 'Ctrl+N', run: () => setCanvasDialog('new') },
        { label: 'Ouvrir…', shortcut: 'Ctrl+O', run: () => void actions.openMedia() },
        { label: 'Remplacer le média…', run: () => void actions.replaceMedia(), disabled: !replaceable },
        'sep',
        { label: 'Nouvel onglet', shortcut: 'Ctrl+T', run: () => workspace.newTab() },
        { label: "Fermer l'onglet", shortcut: 'Ctrl+W', run: () => void workspace.close(workspace.activeId()) },
        'sep',
        { label: 'Ouvrir un projet…', shortcut: 'Ctrl+Maj+O', run: () => void actions.openProject() },
        { label: 'Enregistrer', shortcut: 'Ctrl+S', run: () => void actions.saveProject() },
        { label: 'Enregistrer sous…', shortcut: 'Ctrl+Maj+S', run: () => void actions.saveProject(true) },
        { label: 'Exporter le paquet (.pmp)…', run: () => void actions.exportPackage() },
        'sep',
        { label: 'Exporter…', shortcut: 'Ctrl+E', run: () => setExporting(true), disabled: !hasSource },
        'sep',
        { label: 'Quitter', shortcut: 'Alt+F4', run: () => void platform.window.close() },
      ],
    },
    {
      label: 'Édition',
      items: [
        { label: `Annuler${store.undoLabel() ? ` ${store.undoLabel()}` : ''}`, shortcut: 'Ctrl+Z', run: () => store.undo(), disabled: !store.canUndo() },
        { label: `Rétablir${store.redoLabel() ? ` ${store.redoLabel()}` : ''}`, shortcut: 'Ctrl+Maj+Z', run: () => store.redo(), disabled: !store.canRedo() },
        'sep',
        { label: 'Dupliquer le calque', shortcut: 'Ctrl+J', run: () => activeId && store.apply('Dupliquer', (p) => duplicateLayer(p, activeId)), disabled: !activeId },
        { label: 'Supprimer le calque', shortcut: 'Suppr', run: deleteActive, disabled: !activeId },
        'sep',
        {
          label: project.canvas ? 'Format du canevas…' : 'Recadrer au format…',
          run: () => setCanvasDialog('format'),
          disabled: !hasSource && !project.canvas,
        },
      ],
    },
    {
      label: 'Calque',
      items: [
        { label: 'Ajouter un média…', shortcut: 'Ctrl+Maj+M', run: () => void actions.addMedia(), disabled: !hasSource && !project.canvas },
        { label: 'Ajouter un son…', run: () => void actions.addAudio(), disabled: !hasSource && !project.canvas },
        {
          label: 'Ajouter un effet…',
          shortcut: 'Maj+A',
          // Le menu se ferme d'abord, puis le choix d'effet s'ouvre.
          run: () => setTimeout(() => window.dispatchEvent(new Event(OPEN_EFFECT_PICKER))),
          disabled: !hasSource,
        },
        {
          label: 'Nouvelle région',
          run: () => {
            let gid = ''
            store.apply('Nouvelle région', (p) => {
              const r = createRegion(p, activeId)
              gid = r.groupId
              return r.project
            })
            session.update({ activeLayerId: gid, ...(services.tools.get('select-rect') ? { activeToolId: 'select-rect' } : {}) })
          },
          disabled: !hasSource,
        },
        'sep',
        { label: 'Grouper', shortcut: 'Ctrl+G', run: group, disabled: !hasSource },
        { label: 'Monter', shortcut: 'Ctrl+]', run: () => activeId && store.apply('Monter', (p) => moveLayer(p, activeId, 1)), disabled: !activeId },
        { label: 'Descendre', shortcut: 'Ctrl+[', run: () => activeId && store.apply('Descendre', (p) => moveLayer(p, activeId, -1)), disabled: !activeId },
        {
          label: active?.visible === false ? 'Afficher' : 'Masquer',
          run: () => active && store.apply('Visibilité', (p) => setLayerProps(p, active.id, { visible: !active.visible })),
          disabled: !active,
        },
      ],
    },
    {
      label: 'Affichage',
      items: [
        { label: 'Ajuster à la fenêtre', shortcut: 'Ctrl+0', run: () => session.setView({ fit: true }), disabled: !hasSource },
        { label: 'Taille réelle', shortcut: 'Ctrl+1', run: () => session.setView({ zoom: 1, panX: 0, panY: 0, fit: false }), disabled: !hasSource },
        { label: 'Zoom avant', shortcut: 'Ctrl++', run: () => zoomBy(1.25), disabled: !hasSource },
        { label: 'Zoom arrière', shortcut: 'Ctrl+-', run: () => zoomBy(0.8), disabled: !hasSource },
      ],
    },
    {
      label: 'Lecture',
      items: [
        { label: session.get().playing ? 'Pause' : 'Lecture', shortcut: 'Espace', run: () => playback.toggle(), disabled: !hasSource },
        { label: 'Début', shortcut: 'Origine', run: () => playback.seek(0), disabled: !hasSource },
        { label: 'Trame précédente', shortcut: '←', run: () => playback.step(-1), disabled: !hasSource },
        { label: 'Trame suivante', shortcut: '→', run: () => playback.step(1), disabled: !hasSource },
        'sep',
        { label: 'Boucle', run: () => session.update({ loop: !loop }), checked: loop },
      ],
    },
    {
      label: 'Aide',
      items: [
        { label: 'Raccourcis', shortcut: 'F1', run: () => setHelp(true) },
        {
          label: 'Journal (bêta)…',
          run: () =>
            void platform
              .journalPath()
              .then((p) => platform.reveal(p, true))
              .catch((e) => session.setStatus(`Journal : ${e instanceof Error ? e.message : String(e)}`, 'error')),
        },
        'sep',
        { label: 'À propos de Supernatural Studio', run: () => setAbout(true) },
      ],
    },
  ]

  // Raccourcis propres aux menus (les autres sont dans App / les outils).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey
      if (e.key === 'Escape') setOpen(null)
      if (e.defaultPrevented || isTyping()) return
      const k = e.key.toLowerCase()
      const run = (fn: () => void) => {
        e.preventDefault()
        fn()
      }
      if (mod && k === 'e' && hasMedia(store.get())) run(() => setExporting(true))
      else if (mod && e.shiftKey && k === 'm') run(() => void actions.addMedia())
      else if (mod && k === 'n') run(() => setCanvasDialog('new'))
      else if (mod && k === 'j' && activeId) run(() => store.apply('Dupliquer', (p) => duplicateLayer(p, activeId)))
      else if (mod && k === 'g') run(group)
      else if (mod && (k === '+' || k === '=')) run(() => zoomBy(1.25))
      else if (mod && k === '-') run(() => zoomBy(0.8))
      else if (mod && k === ']' && activeId) run(() => store.apply('Monter', (p) => moveLayer(p, activeId, 1)))
      else if (mod && k === '[' && activeId) run(() => store.apply('Descendre', (p) => moveLayer(p, activeId, -1)))
      else if (!mod && (e.key === 'Delete' || e.key === 'Backspace') && activeId) run(deleteActive)
      else if (!mod && e.key === 'Home') run(() => playback.seek(0))
      // Onglets
      else if (!mod && e.key === 'F1') run(() => setHelp(true))
      else if (mod && k === 't') run(() => workspace.newTab())
      else if (mod && k === 'w') run(() => void workspace.close(workspace.activeId()))
      else if (mod && e.key === 'Tab') run(() => workspace.cycle(e.shiftKey ? -1 : 1))
      else if (mod && e.key === 'PageDown') run(() => workspace.cycle(1))
      else if (mod && e.key === 'PageUp') run(() => workspace.cycle(-1))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  // Fermer le menu au clic ailleurs.
  useEffect(() => {
    if (open === null) return
    const onDown = (e: PointerEvent) => {
      if (!barRef.current?.contains(e.target as Node)) setOpen(null)
    }
    window.addEventListener('pointerdown', onDown)
    return () => window.removeEventListener('pointerdown', onDown)
  }, [open])

  useEffect(() => {
    const sync = () => void platform.window.isMaximized().then(setMaximized).catch(() => undefined)
    sync()
    return platform.window.onResized(sync)
  }, [platform])

  return (
    <header className={`titlebar${mac ? ' mac' : ''}`} ref={barRef} data-tauri-drag-region>
      {/* Logo seul, dans une case carrée (le nom est dans le titre de la fenêtre). */}
      <button className="tb-brand" title="À propos" onClick={() => setAbout(true)}>
        <svg className="tb-logo" viewBox="0 0 1375 1375" role="img" aria-label="Supernatural Studio">
          <path fill="currentColor" d="M1230 395L730 1145H230V645L980 145L1230 395ZM414 961H643.881L980 395L414 759.356V961Z" />
        </svg>
      </button>
      <nav className="tb-menus">
        {menus.map((m, i) => (
          <div key={m.label} className="tb-menu">
            <button
              className={`tb-menu-btn${open === i ? ' on' : ''}`}
              onClick={() => setOpen(open === i ? null : i)}
              onPointerEnter={() => open !== null && setOpen(i)}
            >
              {m.label}
            </button>
            {open === i ? (
              <div className="tb-dropdown">
                {m.items.map((it, j) =>
                  it === 'sep' ? (
                    <div key={j} className="tb-sep" />
                  ) : (
                    <button
                      key={j}
                      className="tb-item"
                      disabled={it.disabled}
                      onClick={() => {
                        setOpen(null)
                        it.run()
                      }}
                    >
                      <span className="tb-check">{it.checked ? '■' : ''}</span>
                      <span className="tb-label">{it.label}</span>
                      {it.shortcut ? <span className="tb-shortcut">{formatShortcut(it.shortcut, platform.os)}</span> : null}
                    </button>
                  ),
                )}
              </div>
            ) : null}
          </div>
        ))}
      </nav>
      <div className="tb-drag" data-tauri-drag-region />
      <UpdateButton />

      {/* macOS : les boutons natifs (en haut à gauche) remplacent les nôtres. */}
      {mac ? null : (
      <div className="tb-window">
        <button title="Réduire" onClick={() => void platform.window.minimize()}>
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden>
            <rect x="0" y="4.5" width="10" height="1" fill="currentColor" />
          </svg>
        </button>
        <button title={maximized ? 'Restaurer' : 'Agrandir'} onClick={() => void platform.window.toggleMaximize()}>
          {maximized ? (
            <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden>
              <rect x="0.5" y="2.5" width="7" height="7" fill="none" stroke="currentColor" />
              <path d="M2.5 2.5V0.5h7v7h-2" fill="none" stroke="currentColor" />
            </svg>
          ) : (
            <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden>
              <rect x="0.5" y="0.5" width="9" height="9" fill="none" stroke="currentColor" />
            </svg>
          )}
        </button>
        <button className="tb-close" title="Fermer" onClick={() => void platform.window.close()}>
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden>
            <path d="M0.5 0.5l9 9M9.5 0.5l-9 9" stroke="currentColor" />
          </svg>
        </button>
      </div>
      )}
      {exporting ? <ExportDialog onClose={() => setExporting(false)} /> : null}
      {about ? <AboutDialog onClose={() => setAbout(false)} /> : null}
      {help ? <ShortcutsDialog onClose={() => setHelp(false)} /> : null}
      {canvasDialog ? <CanvasDialog mode={canvasDialog} onClose={() => setCanvasDialog(null)} /> : null}
    </header>
  )
}

/** Ligne des onglets (sous la barre de titre) : un projet par onglet. Clic molette = fermer. */
export function TabBar() {
  const { workspace } = useServices()
  useSyncExternalStore(workspace.subscribe, workspace.version)
  const tabs = workspace.tabs()
  const active = workspace.activeId()
  return (
    <div className="tabbar">
      {tabs.map((t) => (
        <div
          key={t.id}
          className={`tb-tab${t.id === active ? ' on' : ''}`}
          title={t.title}
          onClick={() => workspace.activate(t.id)}
          onAuxClick={(e) => e.button === 1 && void workspace.close(t.id)}
        >
          <Icon name={t.kind === 'video' ? 'film' : t.kind === 'image' ? 'image' : 'square-dashed'} size={14} className="tb-tab-kind" />
          <span className="tb-tab-name">{t.title}</span>
          {t.dirty ? <span className="tb-tab-dirty" aria-label="Modifié" /> : null}
          <button
            className="tb-tab-close"
            title="Fermer  Ctrl+W"
            onClick={(e) => {
              e.stopPropagation()
              void workspace.close(t.id)
            }}
          >
            <Icon name="x" size={12} />
          </button>
        </div>
      ))}
      <button className="tb-tab-new" title="Nouvel onglet  Ctrl+T" onClick={() => workspace.newTab()}>
        <Icon name="plus" size={14} />
      </button>
    </div>
  )
}
