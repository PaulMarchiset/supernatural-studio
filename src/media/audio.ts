// Son dans l'aperçu : chaque fichier est décodé une fois (ffmpeg → PCM 16 bits
// stéréo 48 kHz → AudioBuffer), puis joué avec Web Audio pendant la lecture,
// calé sur la timeline : volume et fondus en automation de gain. L'export ne
// passe pas par ici (mixage ffmpeg, io/sound.rs).

import { gainAt, soundSources, type SoundSource } from '../document/audio'
import type { Project } from '../document/types'
import type { Platform } from '../platform/types'

export const RATE = 48_000

export interface DecodedSound {
  buffer: AudioBuffer | null
  /** Durée (s). */
  duration: number
  /** Crêtes (0..1) par tranche, pour dessiner la forme d'onde. */
  peaks: Float32Array
}

/** Crêtes : maximum absolu par tranche de `n` tranches. */
export function computePeaks(left: Float32Array, right: Float32Array, n: number): Float32Array {
  const out = new Float32Array(n)
  const per = Math.max(1, Math.floor(left.length / n))
  for (let i = 0; i < n; i++) {
    let m = 0
    const end = Math.min(left.length, (i + 1) * per)
    for (let j = i * per; j < end; j++) m = Math.max(m, Math.abs(left[j]), Math.abs(right[j]))
    out[i] = m
  }
  return out
}

const PEAKS = 2048
// Partagé par les onglets : un fichier n'est décodé qu'une fois par session.
const cache = new Map<string, Promise<DecodedSound>>()

export class AudioPlayer {
  private ctx: AudioContext | null = null
  private playing: { src: AudioBufferSourceNode; gain: GainNode }[] = []
  private token = 0

  private platform: Platform

  constructor(platform: Platform) {
    this.platform = platform
  }

  private context(): AudioContext | null {
    if (typeof AudioContext === 'undefined') return null
    this.ctx ??= new AudioContext({ sampleRate: RATE })
    return this.ctx
  }

  /** Décode un fichier (vidéo ou son), une seule fois. */
  load(path: string): Promise<DecodedSound> {
    let p = cache.get(path)
    if (!p) {
      p = this.platform.audio.decode(path).then((bytes) => {
        const pcm = new Int16Array(bytes, 0, Math.floor(bytes.byteLength / 2))
        const frames = Math.floor(pcm.length / 2)
        const left = new Float32Array(frames)
        const right = new Float32Array(frames)
        for (let i = 0; i < frames; i++) {
          left[i] = pcm[2 * i] / 32768
          right[i] = pcm[2 * i + 1] / 32768
        }
        const ctx = this.context()
        let buffer: AudioBuffer | null = null
        if (ctx && frames > 0) {
          buffer = ctx.createBuffer(2, frames, RATE)
          buffer.copyToChannel(left, 0)
          buffer.copyToChannel(right, 1)
        }
        return { buffer, duration: frames / RATE, peaks: computePeaks(left, right, PEAKS) }
      })
      // Un échec n'est pas gardé : on pourra réessayer.
      p.catch(() => cache.delete(path))
      cache.set(path, p)
    }
    return p
  }

  /** Joue le son du projet à partir de l'instant `time` de la timeline. */
  start(project: Project, time: number): void {
    this.stop()
    const ctx = this.context()
    if (!ctx) return
    const my = ++this.token
    if (ctx.state === 'suspended') void ctx.resume()
    const t0 = ctx.currentTime + 0.05
    for (const s of soundSources(project)) {
      if (time >= s.at + s.length) continue
      void this.load(s.path)
        .then((d) => {
          if (my !== this.token || !d.buffer) return
          this.schedule(ctx, d.buffer, s, time, t0)
        })
        .catch((e) => this.platform.log('warn', `son ${s.path} : ${String(e)}`))
    }
  }

  private schedule(ctx: AudioContext, buffer: AudioBuffer, s: SoundSource, time: number, t0: number) {
    // Décodage arrivé en retard : on rattrape le temps écoulé depuis t0.
    const late = Math.max(0, ctx.currentTime - t0)
    const now = time + late
    const local = Math.max(0, now - s.at)
    if (local >= s.length) return
    const when = ctx.currentTime + Math.max(0, s.at - now) + 0.005
    const src = ctx.createBufferSource()
    src.buffer = buffer
    const gain = ctx.createGain()
    // Enveloppe : gain au départ, fin du fondu d'entrée, début et fin du fondu de sortie.
    const points = [local, s.settings.fadeIn, s.length - s.settings.fadeOut, s.length].filter((x) => x >= local && x <= s.length)
    gain.gain.setValueAtTime(gainAt(s.settings, s.length, local), when)
    for (const x of [...new Set(points)].sort((a, b) => a - b)) {
      if (x > local) gain.gain.linearRampToValueAtTime(gainAt(s.settings, s.length, Math.min(x, s.length - 1e-6)), when + (x - local))
    }
    src.connect(gain).connect(ctx.destination)
    src.start(when, s.offset + local, s.length - local)
    this.playing.push({ src, gain })
    src.onended = () => {
      this.playing = this.playing.filter((p) => p.src !== src)
    }
  }

  stop(): void {
    this.token++
    for (const p of this.playing) {
      try {
        p.src.stop()
      } catch {
        // déjà arrêté
      }
      p.src.disconnect()
      p.gain.disconnect()
    }
    this.playing = []
  }
}

