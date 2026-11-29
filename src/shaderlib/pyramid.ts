// Flou gaussien en pyramide, partagé par les effets (Flou, Rêve…) : réductions
// ×2, flou séparable dense au niveau atteint, agrandissements ×2. Rapide même
// sur de très grands rayons. Les passes renvoyées ont la forme de `GpuPass`
// (typage structurel : shaderlib n'importe pas le contrat des effets).

/** Niveaux de réduction ×2 au plus (σ jusqu'à ~1500 px). */
export const MAX_LEVELS = 8
/** σ visé au niveau de travail, en pixels de ce niveau. */
const SIGMA_TARGET = 3

export interface GaussPlan {
  /** Nombre de réductions ×2 avant le flou (0 = pleine taille). */
  levels: number
  /** σ à appliquer au niveau de travail (px de ce niveau). */
  sigma: number
}

/**
 * Flou gaussien de σ (px de rendu) : réduit l'image par 2 tant que σ reste
 * ≥ 3 px au niveau atteint, puis floute de façon dense. Les réductions et
 * agrandissements (boîte / bilinéaire) ajoutent eux-mêmes ≈ 0,47·2^L px de σ,
 * retranchés ici pour que le rayon reste juste.
 */
export function gaussPlan(sigmaPx: number): GaussPlan {
  if (!(sigmaPx > 0)) return { levels: 0, sigma: 0 }
  const levels = Math.max(0, Math.min(MAX_LEVELS, Math.floor(Math.log2(sigmaPx / SIGMA_TARGET))))
  const scale = 2 ** levels
  const extra = levels > 0 ? 0.47 * scale : 0
  const sigma = Math.sqrt(Math.max(sigmaPx * sigmaPx - extra * extra, 0.25)) / scale
  return { levels, sigma }
}

/** Taille d'un niveau de pyramide (au moins 1 px). */
export function levelSize(width: number, height: number, level: number): [number, number] {
  const s = 2 ** level
  return [Math.max(1, Math.round(width / s)), Math.max(1, Math.round(height / s))]
}

/**
 * Réduction ou agrandissement ×2 : le filtrage bilinéaire moyenne les 2×2
 * pixels sources au centre d'un pixel réduit, et interpole le niveau
 * inférieur (déjà très flou) à l'agrandissement.
 */
export const RESAMPLE_FRAG = /* glsl */ `
void main() {
  outColor = texture(u_previous, v_uv);
}
`

/** Flou gaussien séparable dense (σ ≤ ~6,5 px), moyenne en alpha prémultiplié. */
export const GAUSS_FRAG = /* glsl */ `
uniform vec2 u_axis;   // (1,0) horizontal, (0,1) vertical
uniform float u_sigma; // px de cette cible

void main() {
  vec2 lo = 0.5 * u_texel;
  vec2 hi = 1.0 - lo;
  int r = int(ceil(3.0 * u_sigma));
  float k = -0.5 / (u_sigma * u_sigma);
  vec4 acc = vec4(0.0);
  float wsum = 0.0;
  for (int i = -21; i <= 21; i++) {
    if (i < -r || i > r) continue;
    float x = float(i);
    float w = exp(x * x * k);
    vec4 c = texture(u_previous, clamp(v_uv + u_axis * x * u_texel, lo, hi));
    acc += w * vec4(c.rgb * c.a, c.a);
    wsum += w;
  }
  acc /= wsum;
  outColor = acc.a > 1e-6 ? vec4(acc.rgb / acc.a, acc.a) : vec4(0.0);
}
`

interface SizeCtx {
  inputWidth: number
  inputHeight: number
}

export interface PyramidPass<P, C extends SizeCtx> {
  frag: string
  size: (p: P, ctx: C) => [number, number]
  enabled: (p: P, ctx: C) => boolean
  uniforms?: (p: P, ctx: C) => Record<string, number | number[]>
}

/**
 * Passes d'un flou gaussien de σ = `sigmaPx(p, ctx)` px de rendu, appliqué à
 * la sortie précédente. Sortie : pleine taille de l'entrée du calque. Toutes
 * les passes sont désactivées quand σ ≈ 0 ou que `when` est faux.
 */
export function gaussianPyramidPasses<P, C extends SizeCtx>(
  sigmaPx: (p: P, ctx: C) => number,
  when: (p: P, ctx: C) => boolean = () => true,
): PyramidPass<P, C>[] {
  const plan = (p: P, ctx: C) => gaussPlan(sigmaPx(p, ctx))
  const at = (level: number) => (_p: P, ctx: C) => levelSize(ctx.inputWidth, ctx.inputHeight, level)
  const down = Array.from({ length: MAX_LEVELS }, (_, i) => ({
    frag: RESAMPLE_FRAG,
    size: at(i + 1),
    enabled: (p: P, ctx: C) => when(p, ctx) && plan(p, ctx).levels > i,
  }))
  const gauss = (axis: [number, number]) => ({
    frag: GAUSS_FRAG,
    size: (p: P, ctx: C) => levelSize(ctx.inputWidth, ctx.inputHeight, plan(p, ctx).levels),
    enabled: (p: P, ctx: C) => when(p, ctx) && plan(p, ctx).sigma > 0.2,
    uniforms: (p: P, ctx: C) => ({ u_axis: axis, u_sigma: plan(p, ctx).sigma }),
  })
  const up = Array.from({ length: MAX_LEVELS }, (_, k) => {
    const level = MAX_LEVELS - 1 - k
    return {
      frag: RESAMPLE_FRAG,
      size: at(level),
      enabled: (p: P, ctx: C) => when(p, ctx) && plan(p, ctx).levels > level,
    }
  })
  return [...down, gauss([1, 0]), gauss([0, 1]), ...up]
}
