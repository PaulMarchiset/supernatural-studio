// Interface Platform : tout ce qui touche au système (fichiers, décodage,
// export, opérations CPU). L'implémentation Tauri est dans ./tauri.ts ; une
// implémentation web (portfolio) pourra être ajoutée sans toucher au reste.
//
// Règle : aucun fichier hors de src/platform/ n'importe @tauri-apps/*.

import type { PixelFrame } from '../lib/frame'

export type { PixelFrame } from '../lib/frame'

export interface FileFilter {
  name: string
  extensions: string[]
}

export interface DevelopParams {
  /** Exposition en IL. */
  exposure: number
  /** -100 (froid) … +100 (chaud), relatif au « tel quel ». */
  temperature: number
  /** -100 (vert) … +100 (magenta). */
  tint: number
}

export const DEFAULT_DEVELOP: DevelopParams = { exposure: 0, temperature: 0, tint: 0 }

export interface VideoInfo {
  width: number
  height: number
  fps: number
  duration: number
  frameCount: number
  hasAudio: boolean
  codec: string
}

/** Infos de prise de vue (EXIF) ou de la vidéo ; seuls les champs présents sont remplis. */
export interface MediaInfo {
  fileName: string
  format: string
  fileSize: number
  camera?: string | null
  lens?: string | null
  focalLength?: number | null
  aperture?: number | null
  shutter?: string | null
  iso?: number | null
  exposureBias?: number | null
  program?: string | null
  flash?: boolean | null
  date?: string | null
  gps?: [number, number] | null
  artist?: string | null
  duration?: number | null
  fps?: number | null
  codec?: string | null
  hasAudio?: boolean | null
}

export type MediaProbe = { kind: 'raw' } | { kind: 'raster' } | { kind: 'video'; info: VideoInfo }

export interface DecodedInfo {
  kind: 'raw' | 'raster'
  fullWidth: number
  fullHeight: number
  camera: string | null
  asShotWb: [number, number, number]
}

export interface VideoExportOptions {
  path: string
  width: number
  height: number
  fps: number
  /** h264 → MP4 (Instagram) ; prores → MOV ProRes 422 HQ (DaVinci). */
  codec: 'h264' | 'prores'
  /** Crédits de l'auteur (metadata artist / copyright). */
  credit?: string | null
  /** Sons à mixer (io/sound.rs) ; vide = sans son. */
  sounds: { path: string; offset: number; at: number; length: number; gain: number; fadeIn: number; fadeOut: number }[]
}

/** Résultat d'une analyse vidéo (voir src-tauri/src/analysis.rs). */
export interface AnalysisResult {
  kind: string
  /** Fichier du résultat (cache de l'app), lu au rendu par l'opération CPU de l'effet. */
  file: string
  /** Vidéo analysée. */
  source: string
  frames: number
  fps: number
  width: number
  height: number
  shots: number
  points: number
}

export interface CpuOpInfo {
  id: string
  description: string
}

/** Mise à jour disponible (GitHub Releases, plugin updater). */
export interface UpdateInfo {
  version: string
  notes?: string
  /** Télécharge, installe puis relance l'app. */
  install(onProgress?: (done: number, total: number | null) => void): Promise<void>
}

export interface Platform {
  readonly kind: 'tauri' | 'web'
  /** Système : raccourcis ⌘ et barre de titre native sur macOS. */
  readonly os: 'windows' | 'macos' | 'linux'

  /** Fenêtre (barre de titre maison : pas de cadre natif). */
  window: {
    minimize(): Promise<void>
    toggleMaximize(): Promise<void>
    close(): Promise<void>
    isMaximized(): Promise<boolean>
    /** Notifié quand la fenêtre change de taille (agrandie / restaurée). */
    onResized(cb: () => void): () => void
    /**
     * Fermeture de la fenêtre ou de l'app demandée (croix, Alt+F4, ⌘Q…) :
     * `guard` décide (true : on quitte). Renvoie la fonction de désabonnement.
     */
    onQuitRequest(guard: () => Promise<boolean>): () => void
  }

  /** Ouvre un fichier exporté (application par défaut) ou montre son dossier. */
  reveal(path: string, folder: boolean): Promise<void>
  /** Ouvre une adresse https dans le navigateur par défaut. */
  openUrl(url: string): Promise<void>

  /** Journal côté système (terminal de `tauri dev` et fichier journal de l'app). */
  log(level: 'info' | 'warn' | 'error', message: string): void
  /** Chemin du fichier journal (Aide → Journal). */
  journalPath(): Promise<string>

  pickOpenFile(opts: { title: string; filters: FileFilter[] }): Promise<string | null>
  /** Sélection multiple (un onglet par fichier). */
  pickOpenFiles(opts: { title: string; filters: FileFilter[] }): Promise<string[]>
  /** Question oui / non (dialogue natif). */
  confirm(opts: { title: string; message: string; ok: string; cancel: string }): Promise<boolean>
  /** Question à trois réponses (dialogue natif). */
  choose(opts: { title: string; message: string; yes: string; no: string; cancel: string }): Promise<'yes' | 'no' | 'cancel'>
  /** Copies de secours des projets non enregistrés (dossier de données de l'app). */
  recovery: {
    list(): Promise<{ id: string; contents: string }[]>
    write(id: string, contents: string): Promise<void>
    remove(id: string): Promise<void>
  }
  pickSaveFile(opts: { title: string; defaultPath?: string; filters: FileFilter[] }): Promise<string | null>
  readText(path: string): Promise<string>
  /** Fichiers : existence, recherche par nom (dossiers et sous-dossiers). */
  files: {
    exist(paths: string[]): Promise<boolean[]>
    find(roots: string[], names: string[]): Promise<(string | null)[]>
  }
  /** Familles de polices installées sur l'ordinateur (triées). */
  fonts(): Promise<string[]>
  /** Fichiers de réglages de l'app (préréglages…), par nom. */
  settings: {
    read(name: string): Promise<string | null>
    write(name: string, contents: string): Promise<void>
  }
  /** Paquets .pmp (projet + médias, zip). */
  packages: {
    write(dest: string, project: string, files: { src: string; name: string }[]): Promise<void>
    /** Décompresse à côté du paquet ; renvoie le chemin de son project.pmx. */
    open(path: string): Promise<string>
  }
  writeText(path: string, contents: string): Promise<void>
  /** Fichiers déposés sur la fenêtre. Renvoie la fonction de désabonnement. */
  onFileDrop(cb: (paths: string[]) => void): () => void
  /**
   * Fichiers ouverts depuis le système (double-clic sur un .pmx, « Ouvrir
   * avec ») : ceux reçus avant l'abonnement (lancement), puis les suivants.
   */
  onOpenRequest(cb: (paths: string[]) => void): () => void
  /** Mises à jour : null s'il n'y en a pas (ou en développement). */
  updates: { check(): Promise<UpdateInfo | null> }

  probeMedia(path: string): Promise<MediaProbe>
  /** Appareil, objectif, réglages, date… (EXIF) ou infos vidéo. */
  mediaInfo(path: string): Promise<MediaInfo>
  /** Aperçu JPEG embarqué d'un RAW (RGBA8 sRGB), null s'il n'y en a pas. */
  imagePreview(path: string, maxSize: number): Promise<PixelFrame | null>
  /** RGBA f16 linéaire, développé. `maxSize = null` → pleine résolution. */
  decodeImage(path: string, develop: DevelopParams, maxSize: number | null): Promise<PixelFrame & { meta: DecodedInfo }>

  video: {
    open(path: string): Promise<{ id: number; info: VideoInfo }>
    /** Repositionne le décodeur sur la trame `frame` (taille ≤ maxSize). */
    seek(id: number, frame: number, maxSize: number | null): Promise<void>
    /** Trame suivante (RGBA8 sRGB, meta.index) ou null en fin de fichier. */
    /** `skipTo` : les trames antérieures sont jetées côté système (lecture en temps réel). */
    nextFrame(id: number, skipTo?: number): Promise<PixelFrame | null>
    close(id: number): Promise<void>
  }

  /** Trame sRGB u16 (16 bits) ou u8. */
  /** `dpi` : résolution d'impression inscrite dans le fichier. f32 linéaire : TIFF uniquement. */
  exportImage(path: string, format: 'png' | 'tiff', frame: PixelFrame, opts?: { dpi?: number; credit?: string }): Promise<void>

  /** Son d'un fichier (vidéo ou audio) pour l'aperçu : PCM s16le stéréo 48 kHz. */
  audio: { decode(path: string): Promise<ArrayBuffer> }

  videoExport: {
    begin(opts: VideoExportOptions): Promise<number>
    /** u8 pour h264, u16 pour prores. */
    frame(id: number, frame: PixelFrame): Promise<void>
    finish(id: number, cancel?: boolean): Promise<number>
  }

  /** Analyse d'une vidéo entière (ex. 'tracking' : points suivis), annulable. Mise en cache. */
  analysis: {
    run(kind: string, path: string, onProgress: (done: number, total: number) => void, signal?: AbortSignal): Promise<AnalysisResult>
    /**
     * Analyse d'images rendues par le front, envoyées dans l'ordre. `key` décrit
     * ce qui est rendu (calques en dessous) ; avec le fichier `source`, elle
     * nomme le cache. Renvoie le résultat en cache, ou une tâche à alimenter.
     */
    begin(kind: string, key: string, source: string, fps: number): Promise<{ job: number | null; cached: AnalysisResult | null }>
    /** Image suivante : RGBA sRGB u8, grand côté ≤ 960 px. */
    frame(job: number, frame: PixelFrame): Promise<void>
    finish(job: number): Promise<AnalysisResult>
    cancel(job: number): Promise<void>
  }

  cpu: {
    list(): Promise<CpuOpInfo[]>
    /** Entrée RGBA linéaire (f32 ou f16), sortie RGBA f16 linéaire. */
    run(op: string, args: unknown, input: PixelFrame): Promise<PixelFrame>
  }
}
