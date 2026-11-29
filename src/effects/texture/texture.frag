// Texture : grain argentique + relief de support (toile tissée ou papier),
// éclairé en rasant. Repère en px de rendu (y vers le bas) ; le motif est
// défini en px image, donc identique entre aperçu et export (texture.ts).
// Uniforms automatiques : u_grain, u_grainCouleur (bool), u_anime (bool),
// u_support (int : 0 toile, 1 papier, 2 aucun), u_relief, u_lumiere (°).

uniform float u_grainCell;   // taille d'un grain en px de rendu (≥ 1)
uniform float u_grainAmp;    // amplitude (< 1 en aperçu réduit)
uniform float u_motifPx;     // taille du motif de support en px de rendu
uniform float u_reliefVis;   // 0..1, estompé si le motif est sous le pixel

float vnoise(vec2 p, float seed) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  vec2 s = vec2(seed * 57.0, seed * 131.0);
  float a = cfx_hash(i + s);
  float b = cfx_hash(i + vec2(1.0, 0.0) + s);
  float c = cfx_hash(i + vec2(0.0, 1.0) + s);
  float d = cfx_hash(i + vec2(1.0, 1.0) + s);
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

// Grain centré (≈ gaussien : somme de deux bruits).
float grain(vec2 p, float seed) {
  return vnoise(p, seed) + vnoise(p * 1.7 + 19.3, seed + 3.0) - 1.0;
}

// Toile : fils verticaux et horizontaux qui passent alternativement dessus /
// dessous. q en unités de fil.
float weave(vec2 q) {
  vec2 cell = floor(q);
  vec2 f = fract(q);
  float jx = cfx_hash(vec2(cell.x, 7.0));
  float jy = cfx_hash(vec2(13.0, cell.y));
  float tv = 1.0 - pow(abs(2.0 * f.x - 1.0), 2.0 + 2.0 * jx);
  float th = 1.0 - pow(abs(2.0 * f.y - 1.0), 2.0 + 2.0 * jy);
  bool over = mod(cell.x + cell.y, 2.0) < 1.0;
  float hv = tv * (over ? 0.6 + 0.4 * sin(3.14159 * f.y) : 0.35);
  float hh = th * (over ? 0.35 : 0.6 + 0.4 * sin(3.14159 * f.x));
  return max(hv, hh) + 0.08 * vnoise(q * 6.0, 5.0);
}

// Papier : fibres allongées dans plusieurs directions + grain de pâte.
float paper(vec2 q) {
  float h = 0.5 * vnoise(q, 11.0) + 0.25 * vnoise(q * 2.03, 12.0) + 0.125 * vnoise(q * 4.1, 13.0);
  h += 0.25 * vnoise(vec2(q.x * 0.35, q.y * 3.0), 14.0);
  h += 0.25 * vnoise(vec2(q.x * 3.0 + q.y, q.y * 0.35 - q.x * 0.2), 15.0);
  return h;
}

float height(vec2 q) {
  return u_support == 0 ? weave(q) : paper(q);
}

void main() {
  vec4 src = texture(u_input, v_uv);
  vec3 c = src.rgb;
  vec2 P = v_uv * u_inputSize;

  // Relief de support, éclairé par une lumière rasante.
  if (u_support != 2 && u_relief > 0.0 && u_reliefVis > 0.0) {
    vec2 q = P / u_motifPx;
    float d = 0.15;
    float h = height(q);
    float gx = (height(q + vec2(d, 0.0)) - h) / d;
    float gy = (height(q + vec2(0.0, d)) - h) / d;
    vec3 n = normalize(vec3(-gx * 0.6, -gy * 0.6, 1.0));
    float a = radians(u_lumiere);
    vec3 L = normalize(vec3(cos(a), sin(a), 1.2));
    float shade = dot(n, L) / L.z;
    float k = shade * (0.85 + 0.3 * h);
    c *= mix(1.0, k, u_relief * u_reliefVis);
  }

  // Grain, appliqué sur les valeurs encodées (plus visible dans les tons moyens).
  if (u_grain > 0.0) {
    float seed = u_anime ? float(u_frame % 997) : 0.0;
    vec2 g = P / u_grainCell;
    vec3 n = u_grainCouleur
      ? vec3(grain(g, seed), grain(g, seed + 21.0), grain(g, seed + 42.0))
      : vec3(grain(g, seed));
    vec3 s = cfx_linear_to_srgb(c);
    float l = clamp(dot(s, vec3(0.2126, 0.7152, 0.0722)), 0.0, 1.0);
    float w = 0.35 + 2.6 * l * (1.0 - l);
    s += n * u_grain * 0.18 * u_grainAmp * w;
    c = cfx_srgb_to_linear(max(s, 0.0));
  }

  outColor = vec4(c, src.a);
}
