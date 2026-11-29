// Passe finale : tramage ordonné (Bayer, bruit bleu, points fractals) ou
// lecture du résultat de la diffusion d'erreur (u_previous, à la taille de la
// grille). Tout en lumière linéaire.
//
// Uniforms automatiques : u_method (0 Bayer, 1 bruit, 2 points, 3 diffusion),
// u_colorMode (0 par canal, 1 palette, 2 dégradé), u_levels, u_size (px image),
// u_angle (°), u_variation, u_sharpness, u_pixelate, u_perceptual,
// u_contrast, u_threshold, u_palette[16] + u_paletteCount, u_gradient.

uniform sampler2D u_bayer;   // r32f n×n, seuils (rang + 0,5) / n²
uniform sampler2D u_noise;   // r32f 64×64, idem
uniform sampler3D u_dots;    // r8, couches de points (Dither3D)
uniform sampler2D u_ramp;    // r8 256×1, luminosité → seuil
uniform vec3 u_palLab[16];   // palette en OKLab

const float TEXELS_PER_DOT = 16.0;

float g_threshold = 0.5;  // seuil ordonné du pixel (Bayer, bruit)
vec2 g_P = vec2(0.0);     // position dans le motif, en pixels image tournés

// Dither3D (Rune Skovbo Johansen), en 2D image : le niveau fractal dépend de
// la taille des points en pixels image, jamais de la résolution de rendu.
// u_pxScale ne règle que l'anticrénelage du bord des points, si bien que
// l'aperçu est une réduction fidèle de l'export.
float dither3D(vec2 P, float b) {
  b = clamp(b, 0.0, 1.0);
  float dotsPerSide = float(textureSize(u_dots, 0).x) / TEXELS_PER_DOT;
  float dotsTotal = dotsPerSide * dotsPerSide;
  float curve = texture(u_ramp, vec2(b * (255.0 / 256.0) + 0.5 / 256.0, 0.5)).r;

  // Les tons sombres espacent les points (variation 0) ou les rapetissent (1).
  float brightnessMul = pow(curve * 2.0 + 0.001, -(1.0 - u_variation));
  float spacing = max(u_size, 0.05) * brightnessMul; // écart entre points, px image
  float spacingLog = log2(spacing * dotsPerSide);
  float level = floor(spacingLog);
  float f = spacingLog - level;

  vec2 levelUV = P / exp2(level);
  float subLayer = mix(0.25 * dotsTotal, dotsTotal, 1.0 - f);
  subLayer = (subLayer - 0.5) / dotsTotal;
  float pattern = texture(u_dots, vec3(levelUV, subLayer)).r;

  // Netteté ∝ écart entre points en pixels de rendu (≈ 1 px d'anticrénelage).
  float contrast = u_sharpness * 0.8 * spacing * u_pxScale;
  float baseVal = mix(0.5, b, clamp(1.05 / (1.0 + contrast), 0.0, 1.0));
  float bw = clamp((pattern - (1.0 - curve)) * contrast + baseVal, 0.0, 1.0);
  if (b <= 0.0005) bw = 0.0;
  if (b >= 0.9995) bw = 1.0;
  return bw;
}

// 0 ou 1 (doux pour les points) : part de la teinte haute pour une fraction f.
float ditherBit(float f) {
  if (f <= 0.0) return 0.0;
  if (f >= 1.0) return 1.0;
  if (u_method == 2) return dither3D(g_P, f);
  return f > g_threshold ? 1.0 : 0.0;
}

vec3 quantChannels(vec3 lin) {
  float n = float(max(u_levels, 2) - 1);
  vec3 v = toDomain(lin) * n;
  vec3 lo = min(floor(v), n - 1.0);
  vec3 f = v - lo;
  vec3 b = vec3(ditherBit(f.r), ditherBit(f.g), ditherBit(f.b));
  return fromDomain((lo + b) / n);
}

vec3 gradientAt(float t) {
  return texture(u_gradient, vec2(t * (255.0 / 256.0) + 0.5 / 256.0, 0.5)).rgb;
}

vec3 quantGradient(vec3 lin) {
  float tone = u_perceptual ? cfx_linear_to_oklab(lin).x : cfx_luma(lin);
  float n = float(max(u_levels, 2) - 1);
  float x = clamp(tone, 0.0, 1.0) * n;
  float lo = min(floor(x), n - 1.0);
  return mix(gradientAt(lo / n), gradientAt((lo + 1.0) / n), ditherBit(x - lo));
}

// Teinte la plus proche en OKLab, puis la voisine dont le segment passe au
// plus près du pixel ; on trame entre les deux.
vec3 quantPalette(vec3 lin) {
  int count = min(u_paletteCount, 16);
  if (count <= 0) return lin;
  vec3 lab = cfx_linear_to_oklab(lin);
  int i1 = 0;
  float best = 1e9;
  for (int i = 0; i < 16; i++) {
    if (i >= count) break;
    vec3 d = lab - u_palLab[i];
    float e = dot(d, d);
    if (e < best) {
      best = e;
      i1 = i;
    }
  }
  if (count == 1) return u_palette[i1];
  int i2 = i1;
  float bestSeg = 1e9;
  float t = 0.0;
  for (int j = 0; j < 16; j++) {
    if (j >= count) break;
    if (j == i1) continue;
    vec3 e = u_palLab[j] - u_palLab[i1];
    float tj = clamp(dot(lab - u_palLab[i1], e) / max(dot(e, e), 1e-8), 0.0, 1.0);
    vec3 d = lab - (u_palLab[i1] + e * tj);
    float dist = dot(d, d);
    if (dist < bestSeg) {
      bestSeg = dist;
      i2 = j;
      t = tj;
    }
  }
  vec3 a = u_palette[i1];
  vec3 c = u_palette[i2];
  if (!u_perceptual) {
    // Proportion physique : le mélange optique se fait en lumière linéaire.
    vec3 e = c - a;
    t = clamp(dot(lin - a, e) / max(dot(e, e), 1e-10), 0.0, 1.0);
  }
  return mix(a, c, ditherBit(t));
}

vec4 diffused() {
  // u_previous : grille tramée par Rust. Cellules plus grandes qu'un pixel de
  // rendu → bloc net ; plus petites (aperçu) → moyenne de l'empreinte.
  ivec2 gs = textureSize(u_previous, 0);
  vec2 grid = vec2(gs);
  vec2 ratio = grid / u_resolution;
  ivec2 taps = clamp(ivec2(ceil(ratio)), ivec2(1), ivec2(8));
  vec4 sum = vec4(0.0);
  for (int y = 0; y < 8; y++) {
    if (y >= taps.y) break;
    for (int x = 0; x < 8; x++) {
      if (x >= taps.x) break;
      vec2 o = (vec2(float(x), float(y)) + 0.5) / vec2(taps) - 0.5;
      ivec2 p = clamp(ivec2(floor((v_uv + o * u_texel) * grid)), ivec2(0), gs - 1);
      sum += texelFetch(u_previous, p, 0);
    }
  }
  return sum / float(taps.x * taps.y);
}

void main() {
  if (u_method == 3) {
    vec4 d = diffused();
    outColor = vec4(d.rgb, texture(u_input, v_uv).a);
    return;
  }
  vec2 center = 0.5 * u_imageSize;
  float a = radians(u_angle);
  mat2 R = mat2(cos(a), sin(a), -sin(a), cos(a));
  vec2 P = R * (v_uv * u_imageSize - center);
  vec2 uv = v_uv;
  if (u_method <= 1) {
    float size = max(u_size, 0.05);
    vec2 cell = floor(P / size);
    if (u_pixelate) uv = clamp((transpose(R) * ((cell + 0.5) * size) + center) / u_imageSize, 0.0, 1.0);
    if (u_method == 0) {
      ivec2 n = textureSize(u_bayer, 0);
      g_threshold = texelFetch(u_bayer, ivec2(mod(cell, vec2(n))), 0).r;
    } else {
      ivec2 n = textureSize(u_noise, 0);
      g_threshold = texelFetch(u_noise, ivec2(mod(cell, vec2(n))), 0).r;
    }
  } else {
    g_P = P;
  }
  vec4 src = texture(u_input, uv);
  vec3 lin = prepTone(src.rgb);
  vec3 c;
  if (u_colorMode == 1) c = quantPalette(lin);
  else if (u_colorMode == 2) c = quantGradient(lin);
  else c = quantChannels(lin);
  outColor = vec4(c, src.a);
}
