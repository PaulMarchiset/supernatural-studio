// Passe 3 : superposition « vision par ordinateur » sur l'image. Dans l'ordre :
// arcs pointillés (courbes de Bézier), cadres, points, étiquettes « x: 985  y: 649 ».
// Tout est calculé en pixels de l'image pleine résolution (aperçu = export) ;
// l'anticrénelage vaut un pixel de rendu (1 / u_pxScale px image).
//
// Les points arrivent de Rust (format : src-tauri/src/cpu/ops/tracking_encode.rs),
// rangés par priorité. Tout l'aléa (cadre, étiquette, apparition) dépend de
// l'identifiant du point : en vidéo analysée, il le suit d'une image à l'autre.
//
// Préfixé par index.ts : MAXP, MAX_ARCS, ROWS, AGE_MAX, ATLAS_*, G_*.

uniform sampler2D u_points;   // MAXP × ROWS
uniform sampler2D u_glyphs;   // atlas de glyphes mipmappé
uniform sampler2D u_metrics;  // avance (em) de chaque glyphe

float aaPx;
uint sb;

/** Aléa stable 0..1 pour l'identifiant id, tirage k. */
float rnd(uint id, int k) {
  return float(cfx_pcg(cfx_pcg(id ^ sb) + uint(k) * 0x85EBCA6Bu)) / 4294967295.0;
}

struct Pt {
  bool ok;       // valide, au-dessus du seuil, parmi les N premiers
  vec2 p;        // position dessinée (px image, centre du pixel)
  ivec2 xy;      // coordonnées affichées
  uint id;
  float age;     // images depuis la naissance (AGE_MAX : photo)
};

Pt fetchPoint(int i) {
  Pt r;
  vec4 a = texelFetch(u_points, ivec2(i, 0), 0);
  vec4 b = texelFetch(u_points, ivec2(i, 1), 0);
  vec4 c = texelFetch(u_points, ivec2(i, 2), 0);
  r.ok = b.w > 0.5 && b.x >= u_threshold && i < u_count;
  ivec2 px = ivec2(int(a.x + 0.5) * 256 + int(a.y + 0.5), int(a.z + 0.5) * 256 + int(a.w + 0.5));
  // Pas des coordonnées (la référence suit au quart de résolution : 4n + 1).
  int s = max(u_snap, 1);
  if (s > 1) px = (px / s) * s + 1;
  r.xy = px;
  r.p = vec2(px) + 0.5;
  r.id = uint(int(b.y + 0.5) + int(b.z + 0.5) * 2048);
  r.age = c.x;
  return r;
}

/** Fraction d'apparition (0..1) d'un élément, décalé de `lag` (fraction de la durée d'apparition). */
float shown(Pt q, float lag) {
  if (q.age >= AGE_MAX - 0.5 || u_appear <= 0.0) return 1.0;
  float start = (rnd(q.id, 8) * 0.8 + lag) * u_appear;
  return step(start, q.age);
}

float sdBox(vec2 q, vec2 h) {
  vec2 d = abs(q) - h;
  return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
}

float sdSegment(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-6), 0.0, 1.0);
  return length(pa - ba * h);
}

/** Couverture d'un trait d'épaisseur t (px image) à la distance d de son axe. */
float strokeCov(float d, float t) {
  float w = max(t, aaPx);
  return clamp((0.5 * w - d) / aaPx + 0.5, 0.0, 1.0) * (t / w);
}

float fillCov(float sd) { return clamp(0.5 - sd / aaPx, 0.0, 1.0); }

/** « Over » en alpha non prémultiplié. */
vec4 over(vec4 dst, vec3 c, float a) {
  float oa = a + dst.a * (1.0 - a);
  if (oa <= 0.0) return vec4(dst.rgb, 0.0);
  return vec4((c * a + dst.rgb * dst.a * (1.0 - a)) / oa, oa);
}

// --- Étiquettes -------------------------------------------------------------

int nDigits(int v) { return v < 10 ? 1 : v < 100 ? 2 : v < 1000 ? 3 : v < 10000 ? 4 : 5; }

int digitAt(int v, int nd, int j) {
  int p = 1;
  for (int q = 0; q < 4; q++) {
    if (q >= nd - 1 - j) break;
    p *= 10;
  }
  return (v / p) % 10;
}

// "x: " X "  y: " Y
int labelGlyph(int k, ivec2 xy, int ndx) {
  if (k == 0) return G_X;
  if (k == 1) return G_COLON;
  if (k == 2) return G_SPACE;
  k -= 3;
  if (k < ndx) return digitAt(xy.x, ndx, k);
  k -= ndx;
  if (k < 2) return G_SPACE;
  k -= 2;
  if (k == 0) return G_Y;
  if (k == 1) return G_COLON;
  if (k == 2) return G_SPACE;
  return digitAt(xy.y, nDigits(xy.y), k - 3);
}

float glyphAdv(int g) { return texelFetch(u_metrics, ivec2(g, 0), 0).r; }

float labelWidth(ivec2 xy) {
  int ndx = nDigits(xy.x);
  int len = 8 + ndx + nDigits(xy.y);
  float w = 0.0;
  for (int k = 0; k < 18; k++) {
    if (k >= len) break;
    w += glyphAdv(labelGlyph(k, xy, ndx));
  }
  return w;
}

/** Couverture du texte ; l = position en em depuis l'origine (ligne de base, y vers le bas). */
float labelCov(vec2 l, ivec2 xy, float lod) {
  int ndx = nDigits(xy.x);
  int len = 8 + ndx + nDigits(xy.y);
  float pen = 0.0;
  float cov = 0.0;
  float v = (ATLAS_BASE + l.y * ATLAS_FONT) / ATLAS_CELL;
  for (int k = 0; k < 18; k++) {
    if (k >= len) break;
    int g = labelGlyph(k, xy, ndx);
    float ax = (l.x - pen) * ATLAS_FONT + ATLAS_PAD;
    if (g != G_SPACE && ax >= 0.0 && ax <= ATLAS_CELL) {
      vec2 uv = vec2((float(g) * ATLAS_CELL + ax) / ATLAS_W, v);
      cov = max(cov, textureLod(u_glyphs, uv, lod).r);
    }
    pen += glyphAdv(g);
  }
  return cov;
}

// --- Arcs : courbes de Bézier quadratiques ----------------------------------

float dot2(vec2 v) { return dot(v, v); }

/** Distance à la courbe A–C–B (C = point de contrôle) et paramètre t du point le plus proche (d'après I. Quilez). */
vec2 sdBezier(vec2 pos, vec2 A, vec2 C, vec2 B) {
  vec2 a = C - A;
  vec2 b = A - 2.0 * C + B;
  vec2 c = a * 2.0;
  vec2 d = A - pos;
  float kk = 1.0 / max(dot(b, b), 1e-8);
  float kx = kk * dot(a, b);
  float ky = kk * (2.0 * dot(a, a) + dot(d, b)) / 3.0;
  float kz = kk * dot(d, a);
  float p = ky - kx * kx;
  float p3 = p * p * p;
  float q = kx * (2.0 * kx * kx - 3.0 * ky) + kz;
  float h = q * q + 4.0 * p3;
  if (h >= 0.0) {
    h = sqrt(h);
    vec2 x = (vec2(h, -h) - q) / 2.0;
    vec2 uv = sign(x) * pow(abs(x), vec2(1.0 / 3.0));
    float t = clamp(uv.x + uv.y - kx, 0.0, 1.0);
    return vec2(sqrt(dot2(d + (c + b * t) * t)), t);
  }
  float z = sqrt(-p);
  float v = acos(clamp(q / (p * z * 2.0), -1.0, 1.0)) / 3.0;
  float m = cos(v);
  float n = sin(v) * 1.732050808;
  vec2 t = clamp(vec2(m + m, -n - m) * z - kx, 0.0, 1.0);
  float r1 = dot2(d + (c + b * t.x) * t.x);
  float r2 = dot2(d + (c + b * t.y) * t.y);
  return r1 < r2 ? vec2(sqrt(r1), t.x) : vec2(sqrt(r2), t.y);
}

/** Longueur de la courbe de 0 à t (forme close). */
float bezierLength(vec2 A, vec2 C, vec2 B, float t) {
  vec2 a = A - 2.0 * C + B;
  vec2 b = 2.0 * (C - A);
  float qa = 4.0 * dot(a, a);
  float qb = 4.0 * dot(a, b);
  float qc = dot(b, b);
  if (qa < 1e-6 * max(qc, 1e-6)) return sqrt(qc) * t;
  float sa = sqrt(qa);
  float k = (4.0 * qa * qc - qb * qb) / (8.0 * qa * sa);
  float s1 = sqrt(max(qa * t * t + qb * t + qc, 0.0));
  float s0 = sqrt(qc);
  float f1 = (2.0 * qa * t + qb) * s1 / (4.0 * qa) + k * log(max(2.0 * sa * s1 + 2.0 * qa * t + qb, 1e-6));
  float f0 = qb * s0 / (4.0 * qa) + k * log(max(2.0 * sa * s0 + qb, 1e-6));
  return f1 - f0;
}

/** Arc pointillé de a à b ; bend = flèche / corde (signée) ; flèche optionnelle en b. */
float arcCov(vec2 p, vec2 a, vec2 b, float bend, float t) {
  vec2 d = b - a;
  float L = length(d);
  if (L < 1.0) return 0.0;
  vec2 n = vec2(-d.y, d.x) / L;
  // Sommet de la courbe à mi-chemin du contrôle : flèche = bend × corde.
  vec2 ctrl = 0.5 * (a + b) + n * (2.0 * bend * L);
  float reach = 0.5 * t + aaPx + max(6.0 * t, 1.2 * u_dashLength);
  vec2 lo = min(min(a, b), ctrl) - reach;
  vec2 hi = max(max(a, b), ctrl) + reach;
  if (any(lessThan(p, lo)) || any(greaterThan(p, hi))) return 0.0;

  // Coordonnées relatives à a : moins d'erreurs d'arrondi.
  vec2 P = p - a, B = b - a, C = ctrl - a;
  vec2 dt = sdBezier(P, vec2(0.0), C, B);
  float cov = 0.0;
  if (dt.x < 0.5 * t + aaPx) {
    float u = bezierLength(vec2(0.0), C, B, dt.y);
    float dash = max(u_dashLength, 1e-3);
    float ph = mod(u, 2.0 * dash);
    float along = clamp(min(ph, dash - ph) / aaPx + 0.5, 0.0, 1.0);
    cov = strokeCov(dt.x, t) * along;
  }
  if (u_arrows) {
    vec2 tg = normalize(B - C);
    float len = max(6.0 * t, 1.2 * u_dashLength);
    vec2 back1 = mat2(0.819, 0.574, -0.574, 0.819) * -tg;
    vec2 back2 = mat2(0.819, -0.574, 0.574, 0.819) * -tg;
    float da = min(sdSegment(P, B, B + back1 * len), sdSegment(P, B, B + back2 * len));
    cov = max(cov, strokeCov(da, t));
  }
  return cov;
}

void main() {
  vec4 base = u_overlayOnly ? vec4(0.0) : texture(u_input, v_uv);
  outColor = base;
  if (textureSize(u_points, 0) != ivec2(MAXP, ROWS)) return;
  aaPx = 1.0 / max(u_pxScale, 1e-4);
  sb = cfx_pcg(uint(max(u_seed, 0)) * 0x9E3779B9u + 0x632BE5ABu);
  vec2 p = v_uv * u_imageSize;
  float t = u_lineWidth;

  // Arcs (liste préparée par Rust, par priorité) entre points affichés.
  float arcA = 0.0;
  int shownArcs = 0;
  for (int k = 0; k < MAX_ARCS; k++) {
    if (shownArcs >= u_arcs) break;
    vec4 arc = texelFetch(u_points, ivec2(k, 3), 0);
    if (arc.w < 0.5) break;
    Pt qa = fetchPoint(int(arc.x + 0.5));
    Pt qb = fetchPoint(int(arc.y + 0.5));
    if (!qa.ok || !qb.ok) continue;
    shownArcs++;
    if (shown(qa, 0.0) * shown(qb, 0.0) < 0.5) continue;
    arcA = max(arcA, arcCov(p, qa.p, qb.p, arc.z, t));
  }

  // Cadres, points et étiquettes.
  float boxA = 0.0;
  float dotA = 0.0;
  float textA = 0.0;
  float lod = log2(max(ATLAS_FONT / max(u_textSize * u_pxScale, 1e-3), 1.0));
  float dotHalf = 0.5 * u_dotSize;
  for (int i = 0; i < MAXP; i++) {
    if (i >= u_count) break;
    Pt q = fetchPoint(i);
    if (!q.ok) continue;
    vec2 pt = q.p;

    dotA = max(dotA, fillCov(sdBox(p - pt, vec2(dotHalf))) * shown(q, 0.0));

    if (rnd(q.id, 1) < u_boxShare && shown(q, 0.15) > 0.5) {
      float big = pow(rnd(q.id, 2), 3.0);
      float sz = u_boxSize * exp2(mix(-1.2, 2.6, big) * u_boxVariation);
      float asp = exp2(mix(-0.6, 1.4, rnd(q.id, 3)) * u_boxVariation);
      vec2 hb = 0.5 * sz * vec2(inversesqrt(asp), sqrt(asp));
      vec2 room = max(hb - vec2(dotHalf + t), 0.0);
      vec2 c = pt + (vec2(rnd(q.id, 4), rnd(q.id, 5)) * 2.0 - 1.0) * room * 0.7 * u_boxVariation;
      vec2 d = p - c;
      if (all(lessThan(abs(d), hb + vec2(t + aaPx)))) boxA = max(boxA, strokeCov(abs(sdBox(d, hb)), t));
    }

    if (rnd(q.id, 6) < u_labelShare && shown(q, 0.3) > 0.5) {
      // Au-dessus du point, ou en dessous s'il sortirait du haut de l'image.
      float baseY = pt.y - dotHalf - 0.45 * u_textSize;
      if (baseY - 0.75 * u_textSize < 0.0) baseY = pt.y + dotHalf + 1.15 * u_textSize;
      // Bornes larges avant le calcul exact de la largeur.
      if (p.y > baseY - u_textSize - aaPx && p.y < baseY + 0.35 * u_textSize + aaPx && abs(p.x - pt.x) < 12.0 * u_textSize) {
        float w = labelWidth(q.xy) * u_textSize;
        float f = floor(rnd(q.id, 7) * 3.0) * 0.5;
        // Aligné à gauche, centré ou à droite du point, sans sortir de l'image.
        vec2 origin = vec2(clamp(pt.x - f * w, 0.0, max(u_imageSize.x - w, 0.0)), baseY);
        vec2 l = (p - origin) / u_textSize;
        if (l.x > -0.3 && l.x < w / u_textSize + 0.3) textA = max(textA, labelCov(l, q.xy, lod));
      }
    }
  }

  vec4 c = base;
  c = over(c, u_arcColor, arcA);
  c = over(c, u_boxColor, boxA);
  c = over(c, u_dotColor, dotA);
  c = over(c, u_textColor, textA);
  outColor = c;
}
