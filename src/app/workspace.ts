// Onglets : chaque onglet possède son projet (store + historique), sa session
// (vue, temps, outil), son média, son renderer et sa lecture. L'UI ne monte
// que l'onglet actif ; les autres gardent leur aperçu en mémoire.

import { hasMedia, hasVideo, mediaFileName } from '../document/media'
import { DocumentStore } from '../document/store'
import { SessionStore } from '../document/session'
import { Renderer } from '../engine/renderer'
import { effectRegistry } from '../effects/registry'
import { Emitter } from '../lib/util'
import { MediaManager } from '../media/manager'
import type { Platform } from '../platform/types'
import { toolRegistry } from '../tools/registry'
import type { AppActions, Services, TabInfo, WorkspaceApi } from '../ui/services'
import { createActions, OPEN_FILTERS, PROJECT_OPEN_FILTERS } from './actions'
import { createPlayback } from './playback'

interface Tab {
  id: string
  services: Services
  /** Actions propres à l'onglet (sans la logique d'onglets). */
  own: AppActions
  media: MediaManager
  renderer: Renderer
  unsubs: (() => void)[]
}

const isProject = (p: string) => /\.(pmx|pm|json)$/i.test(p)

export function createWorkspace(platform: Platform, onTabCreated?: (tab: { session: SessionStore }) => () => void) {
  const emitter = new Emitter()
  let tabs: Tab[] = []
  let activeId = ''
  let version = 0
  let counter = 0

  const changed = () => {
    version++
    emitter.emit()
  }

  const active = (): Tab => tabs.find((t) => t.id === activeId) ?? tabs[0]
  const isEmpty = (t: Tab) => t.services.store.get().layers.length === 0

  function createTab(): Tab {
    const id = `tab${++counter}`
    const store = new DocumentStore()
    const session = new SessionStore()
    const media = new MediaManager(platform, store, session)
    const renderer = new Renderer({
      store,
      session,
      getFrames: media.getFrames,
      subscribeFrames: media.subscribe,
      cpuRunner: (op, args, input) => platform.cpu.run(op, args, input),
      previewMax: media.previewMax,
      log: (message) => platform.log('info', message),
    })
    const own = createActions({ platform, store, session, media, renderer })
    const playback = createPlayback(store, session, media)
    // Ouvrir un média ou un projet passe par l'espace de travail (nouvel onglet si besoin).
    const actions: AppActions = {
      ...own,
      openMedia: (path) => (path ? openPaths([path]) : openMedia()),
      openProject: (path) => (path ? openPaths([path]) : openProject()),
      newProject: () => newTab(),
      newCanvasProject: (canvas, duration) => targetTab().own.newCanvasProject(canvas, duration),
    }
    const services: Services = { platform, store, session, effects: effectRegistry, tools: toolRegistry, renderer, actions, playback, workspace: api }
    const tab: Tab = { id, services, own, media, renderer, unsubs: [] }
    // Titre et état « modifié » affichés dans les onglets.
    let lastName = store.get().name
    let lastDirty = false
    tab.unsubs.push(
      store.subscribe((p) => {
        if (p.name !== lastName || store.isDirty() !== lastDirty) {
          lastName = p.name
          lastDirty = store.isDirty()
          changed()
        }
      }),
    )
    if (onTabCreated) tab.unsubs.push(onTabCreated({ session }))
    return tab
  }

  function add(tab: Tab, activate = true) {
    tabs = [...tabs, tab]
    if (activate) setActive(tab.id)
    else changed()
  }

  function setActive(id: string) {
    if (id === activeId) return changed()
    const prev = tabs.find((t) => t.id === activeId)
    // La lecture d'un onglet caché s'arrête.
    if (prev?.services.session.get().playing) prev.services.playback.pause()
    activeId = id
    changed()
  }

  /** Onglet où ouvrir : l'actif s'il est vide, sinon un nouveau. */
  function targetTab(): Tab {
    const a = active()
    if (a && isEmpty(a)) return a
    const t = createTab()
    add(t)
    return t
  }

  async function openPaths(paths: string[]) {
    for (const p of paths) {
      const t = targetTab()
      setActive(t.id)
      if (isProject(p)) await t.own.openProject(p)
      else await t.own.openMedia(p)
    }
  }

  /**
   * Fichiers déposés : sur un projet ouvert, proposer d'ajouter les médias
   * comme calques (sinon un onglet par fichier, comme Ouvrir).
   */
  async function dropPaths(paths: string[]) {
    const a = active()
    const media = paths.filter((p) => !isProject(p))
    if (a && !isEmpty(a) && media.length) {
      const names = media.map(mediaFileName).join(', ')
      const add = await platform.confirm({
        title: 'Ajouter un média',
        message: `Ajouter « ${names} » comme calque${media.length > 1 ? 's' : ''} ?`,
        ok: 'Ajouter',
        cancel: 'Nouvel onglet',
      })
      if (add) {
        for (const p of media) await a.own.addMedia(p)
        return openPaths(paths.filter(isProject))
      }
    }
    return openPaths(paths)
  }

  async function openMedia() {
    // Médias et projets : chaque fichier va à son onglet selon son extension.
    const paths = await platform.pickOpenFiles({ title: 'Ouvrir des médias ou des projets', filters: OPEN_FILTERS })
    await openPaths(paths)
  }

  async function openProject() {
    const paths = await platform.pickOpenFiles({ title: 'Ouvrir des projets', filters: PROJECT_OPEN_FILTERS })
    await openPaths(paths)
  }

  function newTab() {
    add(createTab())
  }

  async function close(id: string) {
    const t = tabs.find((x) => x.id === id)
    if (!t) return
    if (t.services.store.isDirty()) {
      const ok = await platform.confirm({
        title: 'Modifications non enregistrées',
        message: `Fermer « ${t.services.store.get().name} » sans enregistrer ?`,
        ok: 'Fermer',
        cancel: 'Annuler',
      })
      if (!ok) return
    }
    const index = tabs.indexOf(t)
    t.services.playback.pause()
    t.media.dispose()
    t.renderer.detach()
    t.unsubs.forEach((u) => u())
    tabs = tabs.filter((x) => x !== t)
    if (tabs.length === 0) {
      add(createTab())
      return
    }
    if (activeId === id) setActive(tabs[Math.min(index, tabs.length - 1)].id)
    else changed()
  }

  const kindOf = (t: Tab): TabInfo['kind'] => {
    const p = t.services.store.get()
    return hasVideo(p) ? 'video' : hasMedia(p) ? 'image' : 'none'
  }

  const api: WorkspaceApi = {
    tabs: (): TabInfo[] => tabs.map((t) => ({ id: t.id, title: t.services.store.get().name, dirty: t.services.store.isDirty(), kind: kindOf(t) })),
    activeId: () => activeId,
    activeServices: () => active().services,
    version: () => version,
    subscribe: (fn) => emitter.subscribe(fn),
    activate: setActive,
    cycle(dir) {
      const i = tabs.findIndex((t) => t.id === activeId)
      if (tabs.length > 1) setActive(tabs[(i + dir + tabs.length) % tabs.length].id)
    },
    newTab,
    close,
  }

  add(createTab())

  return { api, openPaths, dropPaths, active: () => active().services }
}
