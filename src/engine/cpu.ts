// Passes CPU : lecture GPU → opération Rust (via Platform) → texture.
// Cache par clé de contenu ; un seul calcul en vol par emplacement
// (calque + passe) ; pendant un calcul, le dernier résultat est réaffiché.

import type { PixelFrame } from '../lib/frame'
import type { GL, Target } from './gl'

export type CpuRunner = (op: string, args: unknown, input: PixelFrame) => Promise<PixelFrame>

interface SlotState {
  busy: boolean
  last: { key: string; target: Target } | null
  error: string | null
}

export class CpuPassCache {
  private slots = new Map<string, SlotState>()
  private results = new Map<string, { target: Target; used: number }>()
  private pending = new Set<Promise<void>>()
  private gen = 0
  /** Nombre de passes CPU non résolues pendant le dernier rendu. */
  misses = 0

  private g: GL
  private run: CpuRunner
  private onReady: () => void

  constructor(g: GL, run: CpuRunner, onReady: () => void) {
    this.g = g
    this.run = run
    this.onReady = onReady
  }

  beginRender(): void {
    this.misses = 0
  }

  error(slot: string): string | null {
    return this.slots.get(slot)?.error ?? null
  }

  /** Résultat pour `key`, ou le dernier résultat de l'emplacement, ou null (calcul lancé). */
  resolve(slotId: string, key: string, input: Target, op: string, args: unknown, allowStale = true): Target | null {
    const hit = this.results.get(key)
    if (hit) {
      hit.used = this.gen
      return hit.target
    }
    this.misses++
    let slot = this.slots.get(slotId)
    if (!slot) this.slots.set(slotId, (slot = { busy: false, last: null, error: null }))
    if (!slot.busy) {
      slot.busy = true
      const data = this.g.readFloat(input)
      const frame: PixelFrame = { width: input.width, height: input.height, dtype: 'f32', colorSpace: 'linear', data }
      const s = slot
      const p: Promise<void> = this.run(op, args, frame)
        .then((out) => {
          const t = this.g.createTarget(out.width, out.height, 'rgba16f')
          t.persistent = true
          const gl = this.g.gl
          gl.bindTexture(gl.TEXTURE_2D, t.tex)
          gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, out.width, out.height, gl.RGBA, out.dtype === 'f32' ? gl.FLOAT : gl.HALF_FLOAT, out.data)
          gl.bindTexture(gl.TEXTURE_2D, null)
          this.results.set(key, { target: t, used: this.gen })
          s.last = { key, target: t }
          s.error = null
        })
        .catch((e) => {
          s.error = `${op} : ${e instanceof Error ? e.message : String(e)}`
          console.error('[cpu]', s.error)
        })
        .finally(() => {
          s.busy = false
          this.pending.delete(p)
          this.onReady()
        })
      this.pending.add(p)
    }
    const last = slot.last
    if (allowStale && last && this.results.has(last.key)) {
      this.results.get(last.key)!.used = this.gen
      return last.target
    }
    return null
  }

  get busy(): boolean {
    return this.pending.size > 0
  }

  async settle(): Promise<void> {
    while (this.pending.size) await Promise.all([...this.pending])
  }

  /** Libère les résultats inutilisés depuis `keep` rendus. */
  sweep(keep = 3): void {
    this.gen++
    for (const [k, v] of this.results) {
      if (this.gen - v.used > keep) {
        this.g.deleteTarget(v.target)
        this.results.delete(k)
      }
    }
  }
}
