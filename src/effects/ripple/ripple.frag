// Ondulation : vaguelettes / reflet dans l'eau.
//
// Uniforms automatiques : u_mode (0 bruit, 1 vagues, 2 les deux), u_amount,
// u_scaleX, u_scaleY (px image), u_angle, u_cross (%), u_seed, u_octaves,
// u_roughness, u_turbulence, u_sharpness, u_horizon (%), u_growth,
// u_perspective, u_reflect, u_darken (%), u_tint, u_speed, u_flow, u_phase,
// u_blur, u_streaks (px image), u_chroma (%).
// Uniforms calculés (ripple.ts) : voir les déclarations ci-dessous.
//
// Tout le champ est calculé en pixels de l'image pleine résolution (q) : le
// motif est le même en aperçu et à l'export. Anticrénelage : 4 sous-échantillons
// en grille tournée par pixel de rendu (4 hauteurs distinctes : les bandes fines
// horizontales sont bien résolues) ; les octaves plus fines qu'un demi-pixel de
// rendu s'effacent.

uniform vec2 u_dir;          // direction du déplacement (unitaire)
uniform float u_tau;         // temps de l'eau = temps × vitesse + phase
uniform vec4 u_oct[6];       // par octave : dérive (xy), décalage (zw)
uniform float u_octW[6];     // poids des octaves (somme 1)
uniform float u_crossNorm;   // normalisation du champ vertical
uniform vec4 u_waves[6];     // vecteur d'onde (xy), phase (z)
uniform vec4 u_wavesB[6];    // poids (x), pulsation (y), |k| (z)
uniform float u_k;           // perspective
uniform int u_taps;          // prises de flou par sous-échantillon
uniform float u_chromaK;     // aberration : écart relatif du déplacement R / B

const float TAU = 6.2831853;

vec2 rp_grad(ivec2 c, uint s) {
  uint h = cfx_pcg(uint(c.x & 0x7fffffff) + cfx_pcg(uint(c.y & 0x7fffffff) + s));
  return vec2(float(h & 0xffffu), float(h >> 16u)) * (2.0 / 65535.0) - 1.0;
}

// Bruit simplex 2D, environ -1..1.
float rp_simplex(vec2 p, uint s) {
  const float F2 = 0.3660254038;
  const float G2 = 0.2113248654;
  vec2 b = floor(p + (p.x + p.y) * F2);
  vec2 x0 = p - b + (b.x + b.y) * G2;
  vec2 o = x0.x > x0.y ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  vec2 x1 = x0 - o + G2;
  vec2 x2 = x0 - 1.0 + 2.0 * G2;
  ivec2 i = ivec2(b);
  vec3 w = max(0.5 - vec3(dot(x0, x0), dot(x1, x1), dot(x2, x2)), 0.0);
  w *= w;
  w *= w;
  vec3 n = vec3(dot(rp_grad(i, s), x0), dot(rp_grad(i + ivec2(o), s), x1), dot(rp_grad(i + 1, s), x2));
  return 85.0 * dot(w, n);
}

// fBm. lam = taille en px de rendu d'une unité normalisée (la plus petite des deux échelles).
float rp_fbm(vec2 pn, int octaves, uint seed, float lam) {
  float sum = 0.0;
  float f = 1.0;
  for (int o = 0; o < 6; o++) {
    if (o >= octaves) break;
    float fade = smoothstep(0.35, 0.7, lam / f);
    if (fade > 0.0) {
      vec4 oc = u_oct[o];
      sum += u_octW[o] * fade * rp_simplex(pn * f + oc.xy * u_tau + oc.zw, seed + uint(o) * 0x9E3779B9u);
    }
    f *= 2.0;
  }
  return sum;
}

float rp_waves(vec2 pn, float lam) {
  float sum = 0.0;
  for (int i = 0; i < 6; i++) {
    vec4 k = u_waves[i];
    vec4 b = u_wavesB[i];
    float fade = smoothstep(0.35, 0.7, lam / b.z);
    sum += b.x * fade * sin(TAU * dot(k.xy, pn) + k.z - b.y * u_tau);
  }
  return sum;
}

// Accentue le champ vers des paliers : contours dentelés, taches détachées.
float rp_sharpen(float f) {
  float e = 1.0 / (1.0 + 4.0 * u_sharpness);
  return sign(f) * pow(min(abs(f), 1.0), e);
}

// Déplacement (px image) au point q (px image) d'une image de taille img.
vec2 rp_field(vec2 q, vec2 img) {
  float yh = u_horizon * 0.01 * img.y;
  float L = max(img.y - yh, 1.0);
  float t = (q.y - yh) / L;
  float sl = 1.0 + u_k * max(t, 0.0);
  vec2 m = q;
  if (u_k > 1e-4 && t > 0.0) {
    // Perspective : l'échelle des vagues croît vers le bas (intégrale de 1/sl, continue à l'horizon).
    m.y = yh + L * log(sl) / u_k;
    m.x = 0.5 * img.x + (q.x - 0.5 * img.x) / sl;
  }
  vec2 n = vec2(-u_dir.y, u_dir.x);
  vec2 sc = max(vec2(u_scaleX, u_scaleY), vec2(0.5));
  vec2 pn = vec2(dot(m, u_dir), dot(m, n)) / sc;
  float lam = min(sc.x, sc.y) * u_pxScale * sl;
  uint seed = uint(u_seed & 0x7fffffff) * 747796405u + 1013904223u;

  if (u_turbulence > 0.0) {
    // Turbulence : les bandes se tordent (déformation du domaine, basse fréquence).
    float w = rp_simplex(pn * vec2(0.5, 0.35) + u_oct[0].xy * 0.5 * u_tau + vec2(153.1, 271.7), seed ^ 0x68E31DA4u);
    pn += u_turbulence * vec2(0.5, 1.5) * w;
  }

  float f = 0.0;
  if (u_mode != 1) f += rp_fbm(pn, u_octaves, seed, lam);
  if (u_mode != 0) f += rp_waves(pn, lam);
  if (u_mode == 2) f *= 0.7;
  f = rp_sharpen(f);

  float g = 0.0;
  if (u_cross > 0.0) {
    g = rp_fbm(pn + vec2(517.7, 389.1), min(u_octaves, 2), seed ^ 0xB5297A4Du, lam) * u_crossNorm;
    g = rp_sharpen(g) * u_cross * 0.01;
  }

  float grow = mix(1.0, clamp(t, 0.0, 1.0), u_growth);
  return (u_dir * f + n * g) * u_amount * grow;
}

vec2 rp_uv(vec2 s) {
  return clamp(s * u_pxScale / u_inputSize, vec2(0.0), vec2(1.0));
}

vec4 rp_tap(vec2 s, vec2 d) {
  vec4 c = texture(u_input, rp_uv(s + d));
  if (u_chromaK > 0.0) {
    c.r = texture(u_input, rp_uv(s + d * (1.0 + u_chromaK))).r;
    c.b = texture(u_input, rp_uv(s + d * (1.0 - u_chromaK))).b;
  }
  return c;
}

void main() {
  float px = max(u_pxScale, 1e-6);
  vec2 P = v_uv * u_inputSize;     // px de rendu (centre du pixel)
  vec2 img = u_inputSize / px;     // taille de l'image en px image
  vec2 qc = P / px;                // centre du pixel en px image
  float yh = u_horizon * 0.01 * img.y;
  vec2 n = vec2(-u_dir.y, u_dir.x);
  vec4 orig = texture(u_input, v_uv);

  // Point de lecture sans déplacement (reflet : symétrique par rapport à l'horizon ;
  // au-delà du haut de l'image, rp_uv répète la ligne du bord).
  vec2 sc = qc;
  if (u_reflect) sc.y = 2.0 * yh - qc.y;

  vec2 SS[4] = vec2[4](vec2(0.125, 0.375), vec2(-0.375, 0.125), vec2(-0.125, -0.375), vec2(0.375, -0.125));
  int taps = clamp(u_taps, 1, 8);
  float total = float(4 * taps);
  vec3 shade = u_tint * (1.0 - u_darken * 0.01);

  vec4 acc = vec4(0.0);
  for (int i = 0; i < 4; i++) {
    vec2 q = (P + SS[i]) / px;
    if (u_reflect && q.y <= yh) {
      // Au-dessus de l'horizon : image intacte (la limite est anticrénelée par les sous-échantillons).
      acc += orig * float(taps);
      continue;
    }
    // Le champ est échantillonné au sous-pixel, la couleur est lue autour du centre :
    // un champ constant rend l'image exacte, sans flou d'échantillonnage.
    vec2 d = rp_field(q, img);
    vec4 c = vec4(0.0);
    for (int j = 0; j < 8; j++) {
      if (j >= taps) break;
      // Flou : réseau de rang 1 sur le rectangle (Flou le long de d, Traînées le long de n),
      // entrelacé entre les 4 sous-échantillons.
      float k = float(j * 4 + i) + 0.5;
      float a = k / total - 0.5;
      float b = fract(k * 0.6180340) - 0.5;
      c += rp_tap(sc + u_dir * (a * u_blur) + n * (b * u_streaks), d);
    }
    if (u_reflect) c.rgb *= shade;
    acc += c;
  }
  outColor = acc / total;
}
