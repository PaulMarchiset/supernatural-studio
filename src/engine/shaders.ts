// Shaders internes du moteur : copie, composition (modes de fusion), sortie
// écran, encodage pour l'export.

import type { BlendMode } from '../document/types'
import { BLEND_MODES } from '../document/types'
import { GLSL_COLOR } from '../shaderlib'

const HEAD = `#version 300 es
precision highp float;
precision highp int;
in vec2 v_uv;
out vec4 outColor;
${GLSL_COLOR}
`

/** Copie (l'échantillonnage d'une texture SRGB8_ALPHA8 la linéarise). */
export const COPY_FRAG = `${HEAD}
uniform sampler2D u_tex;
void main() { outColor = texture(u_tex, v_uv); }`

/**
 * Trame vidéo 4:2:0 (plage limitée) → RGB linéaire. Les valeurs RGB décodées
 * sont traitées comme sRGB, comme le faisait la conversion RGBA de ffmpeg.
 * u_coef = (R←V, G←U, G←V, B←U) selon la matrice de la source.
 */
export const YUV_FRAG = `${HEAD}
uniform sampler2D u_y;
uniform sampler2D u_u;
uniform sampler2D u_v;
uniform vec4 u_coef;
void main() {
  float y = (texture(u_y, v_uv).r * 255.0 - 16.0) / 219.0;
  float u = (texture(u_u, v_uv).r * 255.0 - 128.0) / 224.0;
  float v = (texture(u_v, v_uv).r * 255.0 - 128.0) / 224.0;
  vec3 rgb = vec3(y + u_coef.x * v, y - u_coef.y * u - u_coef.z * v, y + u_coef.w * u);
  outColor = vec4(cfx_srgb_to_linear(clamp(rgb, 0.0, 1.0)), 1.0);
}`

/** Coefficients de YUV_FRAG par matrice. */
export const YUV_COEFS: Record<string, [number, number, number, number]> = {
  bt709: [1.5748, 0.187324, 0.468124, 1.8556],
  bt601: [1.402, 0.344136, 0.714136, 1.772],
  bt2020: [1.4746, 0.164553, 0.571353, 1.8814],
}

export const BLEND_INDEX: Record<BlendMode, number> = Object.fromEntries(BLEND_MODES.map((m, i) => [m, i])) as Record<
  BlendMode,
  number
>

/**
 * Composition W3C (non prémultiplié) : B(Cb, Cs) selon le mode, puis
 * source-over avec alpha = alpha_effet × opacité × masque.
 * Les modes séparables qui supposent [0,1] reçoivent des valeurs bornées ;
 * normal / produit / différence / non séparables restent en HDR.
 */
export const COMPOSITE_FRAG = `${HEAD}
uniform sampler2D u_below;
uniform sampler2D u_top;
uniform sampler2D u_mask;
uniform int u_mode;
uniform float u_opacity;
uniform bool u_hasMask;
uniform bool u_maskInvert;
// Progression (document/fade.ts, fadeWeight) : 0 aucune, 1 linéaire, 2 radiale.
uniform int u_fadeKind;
uniform vec2 u_fadeA;      // début, en px de la cible
uniform vec2 u_fadeB;      // fin, en px de la cible
uniform bool u_fadeInvert;
uniform vec2 u_size;

float fadeWeight() {
  if (u_fadeKind == 0) return 1.0;
  vec2 p = v_uv * u_size;
  vec2 d = u_fadeB - u_fadeA;
  float len2 = max(dot(d, d), 1e-6);
  float t = u_fadeKind == 1 ? dot(p - u_fadeA, d) / len2 : length(p - u_fadeA) / sqrt(len2);
  float w = 1.0 - smoothstep(0.0, 1.0, clamp(t, 0.0, 1.0));
  return u_fadeInvert ? 1.0 - w : w;
}

float lum(vec3 c) { return cfx_luma(c); }
vec3 clipColor(vec3 c) {
  float l = lum(c); float n = min(min(c.r, c.g), c.b); float x = max(max(c.r, c.g), c.b);
  if (n < 0.0) c = l + (c - l) * l / max(l - n, 1e-6);
  if (x > 1.0 && l <= 1.0) c = l + (c - l) * (1.0 - l) / max(x - l, 1e-6);
  return c;
}
vec3 setLum(vec3 c, float l) { return clipColor(c + (l - lum(c))); }
float sat(vec3 c) { return max(max(c.r, c.g), c.b) - min(min(c.r, c.g), c.b); }
vec3 setSat(vec3 c, float s) {
  float mx = max(max(c.r, c.g), c.b); float mn = min(min(c.r, c.g), c.b);
  return mx > mn ? (c - mn) * s / (mx - mn) : vec3(0.0);
}
float softLight(float b, float s) {
  if (s <= 0.5) return b - (1.0 - 2.0 * s) * b * (1.0 - b);
  float d = b <= 0.25 ? ((16.0 * b - 12.0) * b + 4.0) * b : sqrt(b);
  return b + (2.0 * s - 1.0) * (d - b);
}
float hardLight(float b, float s) { return s <= 0.5 ? b * 2.0 * s : 1.0 - (1.0 - b) * (1.0 - (2.0 * s - 1.0)); }
float dodge(float b, float s) { return b <= 0.0 ? 0.0 : (s >= 1.0 ? 1.0 : min(1.0, b / (1.0 - s))); }
float burn(float b, float s) { return b >= 1.0 ? 1.0 : (s <= 0.0 ? 0.0 : 1.0 - min(1.0, (1.0 - b) / s)); }

vec3 blendMode(vec3 b, vec3 s) {
  vec3 cb = clamp(b, 0.0, 1.0), cs = clamp(s, 0.0, 1.0);
  switch (u_mode) {
    case 0: return s;                                   // normal
    case 1: return min(b, s);                           // obscurcir
    case 2: return b * s;                               // produit
    case 3: return vec3(burn(cb.r, cs.r), burn(cb.g, cs.g), burn(cb.b, cs.b));
    case 4: return max(b, s);                           // éclaircir
    case 5: return cb + cs - cb * cs;                   // écran
    case 6: return vec3(dodge(cb.r, cs.r), dodge(cb.g, cs.g), dodge(cb.b, cs.b));
    case 7: return vec3(hardLight(cs.r, cb.r), hardLight(cs.g, cb.g), hardLight(cs.b, cb.b)); // incrustation
    case 8: return vec3(softLight(cb.r, cs.r), softLight(cb.g, cs.g), softLight(cb.b, cs.b));
    case 9: return vec3(hardLight(cb.r, cs.r), hardLight(cb.g, cs.g), hardLight(cb.b, cs.b));
    case 10: return abs(b - s);                         // différence
    case 11: return cb + cs - 2.0 * cb * cs;            // exclusion
    case 12: return setLum(setSat(s, sat(b)), lum(b));  // teinte
    case 13: return setLum(setSat(b, sat(s)), lum(b));  // saturation
    case 14: return setLum(s, lum(b));                  // couleur
    case 15: return setLum(b, lum(s));                  // luminosité
  }
  return s;
}

void main() {
  vec4 below = texture(u_below, v_uv);
  vec4 top = texture(u_top, v_uv);
  float m = u_hasMask ? texture(u_mask, v_uv).r : 1.0;
  if (u_maskInvert) m = 1.0 - m;
  m *= fadeWeight();
  float as = clamp(top.a * u_opacity * m, 0.0, 1.0);
  float ab = below.a;
  vec3 mixed = (1.0 - ab) * top.rgb + ab * blendMode(below.rgb, top.rgb);
  float ao = as + ab * (1.0 - as);
  vec3 co = as * mixed + (1.0 - as) * ab * below.rgb;
  outColor = vec4(ao > 0.0 ? co / ao : vec3(0.0), ao);
}`

/** Affichage : vue (zoom / déplacement), damier sous l'alpha, linéaire → sRGB. */
export const DISPLAY_FRAG = `${HEAD}
uniform sampler2D u_tex;
uniform vec2 u_canvas;      // taille du canvas en pixels physiques
uniform vec4 u_rect;        // rectangle de l'image en pixels physiques (x, y haut-gauche, w, h)
uniform vec3 u_bg;
void main() {
  vec2 px = vec2(gl_FragCoord.x, u_canvas.y - gl_FragCoord.y);
  vec2 uv = (px - u_rect.xy) / u_rect.zw;
  if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) { outColor = vec4(u_bg, 1.0); return; }
  vec4 c = texture(u_tex, uv);
  vec2 ck = floor(px / 8.0);
  vec3 checker = mix(vec3(0.16), vec3(0.22), mod(ck.x + ck.y, 2.0));
  vec3 lin = mix(cfx_srgb_to_linear(checker), max(c.rgb, 0.0), clamp(c.a, 0.0, 1.0));
  vec3 s = cfx_linear_to_srgb(lin);
  // Tramage triangulaire léger : évite les bandes sur un écran 8 bits.
  float n = fract(sin(dot(px, vec2(12.9898, 78.233))) * 43758.5453) + fract(sin(dot(px, vec2(39.3468, 11.135))) * 24634.6345) - 1.0;
  outColor = vec4(s + n / 255.0, 1.0);
}`

/** Encodage export : linéaire → sRGB borné, pour une bande de lignes [u_y0, u_y0 + hauteur). */
export const ENCODE_FRAG = `${HEAD}
uniform sampler2D u_tex;
uniform vec2 u_size;     // taille de l'image complète
uniform float u_y0;      // première ligne de la bande
uniform bool u_dither8;  // tramage pour une sortie 8 bits
void main() {
  vec2 px = vec2(gl_FragCoord.x, gl_FragCoord.y + u_y0);
  vec4 c = texelFetch(u_tex, ivec2(px), 0);
  vec3 s = clamp(cfx_linear_to_srgb(c.rgb), 0.0, 1.0);
  if (u_dither8) {
    float n = fract(sin(dot(px, vec2(12.9898, 78.233))) * 43758.5453) + fract(sin(dot(px, vec2(39.3468, 11.135))) * 24634.6345) - 1.0;
    s = clamp(s + n / 255.0, 0.0, 1.0);
  }
  outColor = vec4(s, clamp(c.a, 0.0, 1.0));
}`

/** Aplat (fond du canevas, ou transparent sans canevas fixe). */
export const SOLID_FRAG = `${HEAD}
uniform vec4 u_color;
void main() { outColor = u_color; }`

/**
 * Placement d'un calque média sur le canevas. Pour chaque pixel de rendu :
 * grille de n×n échantillons (filtre boîte quand le média est réduit),
 * couverture analytique des bords (anticrénelage). Sur le fond opaque
 * (u_overBg, calque du bas composé tel quel) : média par-dessus le fond ;
 * sinon couleur non prémultipliée et alpha = couverture, pour la composition
 * du calque (fusion, opacité, masque).
 * u_row0 / u_row1 : transformation pixels canevas → pixels média.
 */
export const PLACE_FRAG = `${HEAD}
uniform sampler2D u_tex;
uniform vec2 u_canvas;       // taille du canevas (pixels canevas pleine taille)
uniform vec2 u_resolution;   // taille de rendu
uniform vec2 u_media;        // taille du média (pixels pleine résolution)
uniform vec3 u_row0;
uniform vec3 u_row1;
uniform float u_mediaPerPx;  // pixels média par pixel de rendu
uniform int u_taps;          // échantillons par axe (1..8)
uniform bool u_overBg;
uniform vec4 u_bg;           // fond, linéaire (alpha 0 : transparent)
void main() {
  vec2 px = u_canvas / u_resolution;
  vec2 p0 = v_uv * u_canvas;
  vec3 acc = vec3(0.0);
  float aw = 0.0;
  for (int j = 0; j < 8; j++) {
    if (j >= u_taps) break;
    for (int i = 0; i < 8; i++) {
      if (i >= u_taps) break;
      vec2 p = p0 + (vec2(float(i), float(j)) + 0.5) / float(u_taps) * px - 0.5 * px;
      vec2 m = vec2(dot(u_row0, vec3(p, 1.0)), dot(u_row1, vec3(p, 1.0)));
      float d = min(min(m.x, u_media.x - m.x), min(m.y, u_media.y - m.y));
      float cov = clamp(d / max(u_mediaPerPx, 1e-6) + 0.5, 0.0, 1.0);
      if (cov <= 0.0) continue;
      vec4 c = texture(u_tex, m / u_media);
      float w = cov * clamp(c.a, 0.0, 1.0);
      acc += c.rgb * w;
      aw += w;
    }
  }
  float n = float(u_taps * u_taps);
  float a = aw / n;
  if (!u_overBg) { outColor = vec4(aw > 0.0 ? acc / aw : vec3(0.0), a); return; }
  // Source-over sur le fond (opaque, ou transparent sans canevas).
  float ao = a + u_bg.a * (1.0 - a);
  vec3 co = acc / n + u_bg.rgb * u_bg.a * (1.0 - a);
  outColor = vec4(ao > 0.0 ? co / ao : vec3(0.0), ao);
}`
