// Boîte englobante d'un chemin SVG (attribut `d`), pour cadrer la forme dans
// la texture SDF. Courbes et arcs échantillonnés. Pur.

import type { BBox } from './geometry'

const TOKEN = /([MmLlHhVvCcSsQqTtAaZz])|([-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)/g
const ARITY: Record<string, number> = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: 7, z: 0 }
const STEPS = 16

/** Boîte [x0, y0, x1, y1] du tracé, ou null si le chemin est vide ou illisible. */
export function pathBBox(d: string): BBox | null {
  const tokens: (string | number)[] = []
  for (const m of d.matchAll(TOKEN)) tokens.push(m[1] ?? Number(m[2]))

  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  const add = (x: number, y: number) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return
    if (x < x0) x0 = x
    if (y < y0) y0 = y
    if (x > x1) x1 = x
    if (y > y1) y1 = y
  }

  let cx = 0
  let cy = 0
  let sx = 0
  let sy = 0
  // Dernier point de contrôle (pour S / T).
  let lcx = 0
  let lcy = 0
  let prev = ''
  let cmd = ''
  let i = 0
  while (i < tokens.length) {
    const t = tokens[i]
    if (typeof t === 'string') {
      cmd = t
      i++
      if (cmd === 'z' || cmd === 'Z') {
        cx = sx
        cy = sy
        prev = 'z'
        continue
      }
    } else if (!cmd) return null
    const lower = cmd.toLowerCase()
    const n = ARITY[lower]
    if (n === 0) {
      // Nombre orphelin après Z : ignoré.
      i++
      continue
    }
    const args: number[] = []
    while (args.length < n && i < tokens.length && typeof tokens[i] === 'number') args.push(tokens[i++] as number)
    if (args.length < n) break
    const rel = cmd !== cmd.toUpperCase()
    const ox = rel ? cx : 0
    const oy = rel ? cy : 0
    switch (lower) {
      case 'm':
        cx = sx = ox + args[0]
        cy = sy = oy + args[1]
        add(cx, cy)
        // Les paires suivantes sont des « l » implicites.
        cmd = rel ? 'l' : 'L'
        break
      case 'l':
        cx = ox + args[0]
        cy = oy + args[1]
        add(cx, cy)
        break
      case 'h':
        cx = ox + args[0]
        add(cx, cy)
        break
      case 'v':
        cy = oy + args[0]
        add(cx, cy)
        break
      case 'c':
      case 's': {
        let c1x: number
        let c1y: number
        let k = 0
        if (lower === 'c') {
          c1x = ox + args[0]
          c1y = oy + args[1]
          k = 2
        } else {
          const reflect = prev === 'c' || prev === 's'
          c1x = reflect ? 2 * cx - lcx : cx
          c1y = reflect ? 2 * cy - lcy : cy
        }
        const c2x = ox + args[k]
        const c2y = oy + args[k + 1]
        const ex = ox + args[k + 2]
        const ey = oy + args[k + 3]
        for (let j = 1; j <= STEPS; j++) {
          const u = j / STEPS
          const w = 1 - u
          add(
            w * w * w * cx + 3 * w * w * u * c1x + 3 * w * u * u * c2x + u * u * u * ex,
            w * w * w * cy + 3 * w * w * u * c1y + 3 * w * u * u * c2y + u * u * u * ey,
          )
        }
        lcx = c2x
        lcy = c2y
        cx = ex
        cy = ey
        break
      }
      case 'q':
      case 't': {
        let qx: number
        let qy: number
        let k = 0
        if (lower === 'q') {
          qx = ox + args[0]
          qy = oy + args[1]
          k = 2
        } else {
          const reflect = prev === 'q' || prev === 't'
          qx = reflect ? 2 * cx - lcx : cx
          qy = reflect ? 2 * cy - lcy : cy
        }
        const ex = ox + args[k]
        const ey = oy + args[k + 1]
        for (let j = 1; j <= STEPS; j++) {
          const u = j / STEPS
          const w = 1 - u
          add(w * w * cx + 2 * w * u * qx + u * u * ex, w * w * cy + 2 * w * u * qy + u * u * ey)
        }
        lcx = qx
        lcy = qy
        cx = ex
        cy = ey
        break
      }
      case 'a': {
        const ex = ox + args[5]
        const ey = oy + args[6]
        for (const [px, py] of arcPoints(cx, cy, args[0], args[1], args[2], args[3] !== 0, args[4] !== 0, ex, ey)) add(px, py)
        cx = ex
        cy = ey
        break
      }
    }
    prev = lower
  }
  return x0 <= x1 && y0 <= y1 ? [x0, y0, x1, y1] : null
}

/** Points d'un arc elliptique SVG (conversion en paramétrage central, SVG 1.1 F.6.5). */
export function arcPoints(
  x1: number,
  y1: number,
  rx: number,
  ry: number,
  rotDeg: number,
  large: boolean,
  sweep: boolean,
  x2: number,
  y2: number,
): [number, number][] {
  rx = Math.abs(rx)
  ry = Math.abs(ry)
  if (rx === 0 || ry === 0 || (x1 === x2 && y1 === y2)) return [[x2, y2]]
  const phi = (rotDeg * Math.PI) / 180
  const cos = Math.cos(phi)
  const sin = Math.sin(phi)
  const dx = (x1 - x2) / 2
  const dy = (y1 - y2) / 2
  const xp = cos * dx + sin * dy
  const yp = -sin * dx + cos * dy
  const lambda = (xp * xp) / (rx * rx) + (yp * yp) / (ry * ry)
  if (lambda > 1) {
    rx *= Math.sqrt(lambda)
    ry *= Math.sqrt(lambda)
  }
  const num = rx * rx * ry * ry - rx * rx * yp * yp - ry * ry * xp * xp
  const den = rx * rx * yp * yp + ry * ry * xp * xp
  let coef = Math.sqrt(Math.max(0, num / den))
  if (large === sweep) coef = -coef
  const cxp = (coef * rx * yp) / ry
  const cyp = (-coef * ry * xp) / rx
  const ccx = cos * cxp - sin * cyp + (x1 + x2) / 2
  const ccy = sin * cxp + cos * cyp + (y1 + y2) / 2
  const ang = (ux: number, uy: number, vx: number, vy: number) => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy)
  const t1 = ang(1, 0, (xp - cxp) / rx, (yp - cyp) / ry)
  let dt = ang((xp - cxp) / rx, (yp - cyp) / ry, (-xp - cxp) / rx, (-yp - cyp) / ry)
  if (!sweep && dt > 0) dt -= 2 * Math.PI
  if (sweep && dt < 0) dt += 2 * Math.PI
  const out: [number, number][] = []
  const steps = 32
  for (let j = 1; j <= steps; j++) {
    const t = t1 + (dt * j) / steps
    const ex = rx * Math.cos(t)
    const ey = ry * Math.sin(t)
    out.push([cos * ex - sin * ey + ccx, sin * ex + cos * ey + ccy])
  }
  return out
}
