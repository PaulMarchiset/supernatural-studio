// Petits utilitaires sans dépendance.

let counter = 0

/** Identifiant court et unique dans la session (préfixé). */
export function uid(prefix = 'id'): string {
  counter = (counter + 1) % 1e6
  return `${prefix}_${Date.now().toString(36)}${counter.toString(36)}${Math.random().toString(36).slice(2, 6)}`
}

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t

export type Listener<T> = (value: T) => void

/** Émetteur minimal pour les stores. */
export class Emitter<T = void> {
  private listeners = new Set<Listener<T>>()
  subscribe(fn: Listener<T>): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }
  emit(value: T): void {
    for (const fn of [...this.listeners]) fn(value)
  }
}

export function formatTime(seconds: number, fps: number): string {
  const s = Math.max(0, seconds)
  const m = Math.floor(s / 60)
  const sec = Math.floor(s % 60)
  const f = Math.floor((s % 1) * fps + 1e-6)
  return `${m}:${sec.toString().padStart(2, '0')}:${f.toString().padStart(2, '0')}`
}

export function base64FromBytes(bytes: Uint8Array): string {
  let s = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) s += String.fromCharCode(...bytes.subarray(i, i + chunk))
  return btoa(s)
}

export function bytesFromBase64(b64: string): Uint8Array {
  const s = atob(b64)
  const out = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
  return out
}
