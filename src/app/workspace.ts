// Onglets : chaque onglet possède son projet (store + historique), sa session
// (vue, temps, outil), son média, son renderer et sa lecture. L'UI ne monte
// que l'onglet actif ; les autres gardent leur aperçu en mémoire.

import { hasMedia, hasVideo, mediaFileName } from '../document/media'
import { serializeProject } from '../document/serialize'
import { DocumentStore } from '../document/store'
import type { Project } from '../document/types'
import { SessionStore } from '../document/session'
import { Renderer } from '../engine/renderer'
import { effectRegistry } from '../effects/registry'
import { Emitter } from '../lib/util'
import { MediaManager } from '../media/manager'
import type { Platform } from '../platform/types'
import { toolRegistry } from '../tools/registry'
import type { AppActions, RecoveryItem, Services, TabInfo, WorkspaceApi } from '../ui/services'
import { createActions, OPEN_FILTERS, PROJECT_OPEN_FILTERS } from './actions'
import { BACKUP_EVERY, makeBackup, parseBackup } from './backup'
import { createDialogs } from './dialogs'
import { createPresets } from './presets'
import { createPlayback } from './playback'
import { AudioPlayer } from '../media/audio'

interface Tab {
  id: string
  services: Services
  /** Actions propres à l'onglet (sans la logique d'onglets). */
  own: AppActions
  media: MediaManager
  renderer: Renderer
  unsubs: (() => void)[]
  /** Dernier état écrit en copie de secours (null : aucune copie). */
  backup: Project | null
}


const isAudioFile = (p: string) => /\.(mp3|wav|m4a|aac|flac|ogg|opus|aif|aiff)$/i.test(p)
const isProject = (p: string) => /\.(pmx|pmp|pm|json)$/i.test(p)

export function createWorkspace(system: Platform, onTabCreated?: (tab: { session: SessionStore }) => () => void) {
  const emitter = new Emitter()
  // Les questions (confirmer, enregistrer avant de quitter…) s'affichent dans
  // l'app, pas dans une boîte du système : tout le monde reçoit cette plateforme.
  const dialogs = createDialogs()
  const platform: Platform = { ...system, confirm: dialogs.confirm, choose: dialogs.choose }
  const presets = createPresets(platform)
  let tabs: Tab[] = []
  let activeId = ''
  let version = 0
  let counter = 0
  dialogs.subscribe(() => changed())
  // Préfixe des copies de secours de ce lancement (les onglets se renumérotent à chaque lancement).
  const launch = Date.now().toString(36)
  const backupId = (t: Tab) => `${launch}-${t.id}`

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
    const audio = new AudioPlayer(platform)
    const own = createActions({ platform, store, session, media, renderer, audio })
    const playback = createPlayback(store, session, media, audio)
    // Ouvrir un média ou un projet passe par l'espace de travail (nouvel onglet si besoin).
    const actions: AppActions = {
      ...own,
      openMedia: (path) => (path ? openPaths([path]) : openMedia()),
      openProject: (path) => (path ? openPaths([path]) : openProject()),
      newProject: () => newTab(),
      newCanvasProject: (canvas, duration) => targetTab().own.newCanvasProject(canvas, duration),
    }
    const services: Services = { platform, presets, store, session, effects: effectRegistry, tools: toolRegistry, renderer, actions, playback, workspace: api }
    const tab: Tab = { id, services, own, media, renderer, unsubs: [], backup: null }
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
    // Sons : ajoutés comme pistes son du projet ouvert, à la tête de lecture.
    const sounds = paths.filter(isAudioFile)
    if (sounds.length && a && !isEmpty(a)) {
      for (const p of sounds) await a.own.addAudio(p)
      paths = paths.filter((p) => !isAudioFile(p))
      if (!paths.length) return
    }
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
    dropBackup(t)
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

  // --- Copies de secours et fermeture -----------------------------------------

  function dropBackup(t: Tab) {
    if (!t.backup) return
    t.backup = null
    platform.recovery.remove(backupId(t)).catch((e) => platform.log('warn', `copie de secours : ${String(e)}`))
  }

  /** Écrit la copie des onglets modifiés depuis la dernière, efface celle des onglets enregistrés. */
  async function backupAll() {
    for (const t of tabs) {
      const { store } = t.services
      if (!store.isDirty()) {
        dropBackup(t)
        continue
      }
      const p = store.get()
      if (p === t.backup) continue
      try {
        await platform.recovery.write(backupId(t), makeBackup(p.name, t.own.projectPath(), serializeProject(p)))
        t.backup = p
      } catch (e) {
        platform.log('warn', `copie de secours : ${String(e)}`)
      }
    }
  }

  // Copies trouvées au lancement, en attente de la fenêtre Récupération.
  let found: { id: string; backup: ReturnType<typeof parseBackup> }[] = []
  let pending: RecoveryItem[] = []

  /**
   * Au lancement : copies laissées par un lancement qui s'est mal terminé. Les
   * lisibles sont proposées dans la fenêtre Récupération (UI) ; les autres effacées.
   */
  async function recover() {
    const all = (await platform.recovery.list()).map((e) => ({ id: e.id, backup: parseBackup(e.contents) }))
    for (const e of all.filter((x) => !x.backup)) await platform.recovery.remove(e.id).catch(() => undefined)
    found = all.filter((e) => e.backup)
    pending = found.map((e) => ({ id: e.id, name: e.backup!.name, path: e.backup!.path, savedAt: e.backup!.savedAt }))
    if (pending.length) changed()
  }

  /** Réponse de la fenêtre Récupération : rouvrir `ids`, puis effacer toutes les copies trouvées. */
  async function resolveRecovery(ids: string[]) {
    const keep = new Set(ids)
    for (const e of found) {
      if (!keep.has(e.id)) continue
      try {
        targetTab().own.restoreProject(e.backup!.project, e.backup!.path)
      } catch (err) {
        platform.log('error', `récupération ${e.id} : ${String(err)}`)
      }
    }
    // Les onglets récupérés réécrivent leur propre copie tout de suite.
    if (keep.size) await backupAll()
    await Promise.all(found.map((e) => platform.recovery.remove(e.id).catch(() => undefined)))
    found = []
    pending = []
    changed()
  }

  /** Avant de quitter : proposer d'enregistrer les onglets modifiés. true : on peut quitter. */
  async function guardQuit(): Promise<boolean> {
    const dirty = tabs.filter((t) => t.services.store.isDirty())
    if (dirty.length) {
      const names = dirty.map((t) => t.services.store.get().name)
      const choice = await platform.choose({
        title: 'Modifications non enregistrées',
        message: `${dirty.length > 1 ? `${dirty.length} projets ne sont pas enregistrés` : "Un projet n'est pas enregistré"} : « ${names.join(' », « ')} ».`,
        yes: 'Enregistrer',
        no: 'Quitter sans enregistrer',
        cancel: 'Annuler',
      })
      if (choice === 'cancel') return false
      if (choice === 'yes') {
        for (const t of dirty) {
          setActive(t.id)
          await t.own.saveProject()
          // Dialogue annulé ou écriture impossible : on reste.
          if (t.services.store.isDirty()) return false
        }
      }
    }
    for (const t of tabs) dropBackup(t)
    return true
  }

  const timer = setInterval(() => void backupAll(), BACKUP_EVERY)
  const stop = () => clearInterval(timer)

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
    recoveryItems: () => pending,
    resolveRecovery,
    dialog: dialogs.current,
    answerDialog: dialogs.answer,
  }

  add(createTab())

  return { api, openPaths, dropPaths, recover, guardQuit, stop, active: () => active().services }
}
