// Couleur : réglages de base, dans l'ordre d'un étalonnage.
//   1. Teinte / saturation / vibrance, puis par gamme (OKLCh, lumière linéaire)
//   2. Balance des tons : ombres / tons moyens / hautes lumières
//   3. Courbes : RVB puis par canal              ┐
//   4. LUT 3D (.cube)                            ├ valeurs encodées (sRGB), 0..1
//   5. Noir et blanc ou dégradé                  ┘
// Au-dessus de 1 (HDR), l'excédent linéaire est rendu tel quel après l'étape 2.
//
// Uniforms automatiques : u_hue, u_saturation, u_vibrance, u_channel,
// u_curve, u_curveR, u_curveG, u_curveB (tables 256×1), u_range,
// u_hueReds … u_lumMagentas, u_shadows, u_midtones, u_highlights (vec3
// linéaires), u_balance, u_lut (+ u_lutSize), u_lutAmount, u_mono,
// u_monoGradient, u_monoAmount.
// Uniforms calculés (color.ts) : ci-dessous.

uniform float u_rangeHue[6];   // teinte OKLCh du centre de chaque gamme (°)
uniform float u_rangePrev[6];  // écart jusqu'à la gamme précédente (°)
uniform float u_rangeNext[6];  // écart jusqu'à la gamme suivante (°)
uniform vec3 u_rangeShift[6];  // teinte (°), saturation, luminosité (−1..1) de chaque gamme
uniform bool u_useRanges;
uniform bool u_useCurves;
uniform bool u_useHsl;

const float DEG = 0.017453292519943295;

float co_hueDelta(float a, float b) {
  return mod(b - a + 180.0, 360.0) - 180.0;
}

/** 1. Teinte, saturation, vibrance et gammes, en OKLCh. */
vec3 co_hsl(vec3 lin) {
  vec3 lab = cfx_linear_to_oklab(lin);
  float C = length(lab.yz);
  float h = atan(lab.z, lab.y) / DEG;
  float dh = u_hue;
  float sat = 1.0 + u_saturation * 0.01;
  float dl = 0.0;
  if (u_useRanges) {
    // Les gris n'appartiennent à aucune gamme.
    float gate = smoothstep(0.005, 0.04, C);
    for (int i = 0; i < 6; i++) {
      float d = co_hueDelta(u_rangeHue[i], h);
      float span = d >= 0.0 ? u_rangeNext[i] : u_rangePrev[i];
      float w = 1.0 - min(1.0, abs(d) / max(span, 1e-3));
      w = w * w * (3.0 - 2.0 * w) * gate;
      vec3 s = u_rangeShift[i];
      dh += w * s.x;
      sat += w * s.y;
      dl += w * s.z;
    }
  }
  // Vibrance : surtout les couleurs peu saturées (les peaux et le déjà vif bougent peu).
  float vib = u_vibrance * 0.01 * (1.0 - smoothstep(0.0, 0.2, C));
  C *= max(0.0, sat) * max(0.0, 1.0 + vib);
  float L = lab.x * (1.0 + 0.5 * dl);
  float hr = (h + dh) * DEG;
  return cfx_oklab_to_linear(vec3(L, C * cos(hr), C * sin(hr)));
}

/** 2. Balance des tons : chaque couleur (blanc = neutre) teinte sa plage, luminance gardée. */
vec3 co_balance(vec3 lin) {
  vec3 ts = u_shadows / max(cfx_luma(u_shadows), 1e-4);
  vec3 tm = u_midtones / max(cfx_luma(u_midtones), 1e-4);
  vec3 th = u_highlights / max(cfx_luma(u_highlights), 1e-4);
  float y = cfx_linear_to_srgb(vec3(clamp(cfx_luma(lin), 0.0, 1.0))).x;
  float p = clamp(0.5 + u_balance * 0.004, 0.1, 0.9);
  float ws = 1.0 - smoothstep(0.0, p, y);
  float wh = smoothstep(p, 1.0, y);
  float wm = max(0.0, 1.0 - ws - wh);
  return lin * (vec3(1.0) + ws * (ts - 1.0) + wm * (tm - 1.0) + wh * (th - 1.0));
}

float co_curve(sampler2D t, float x) {
  return texture(t, vec2((clamp(x, 0.0, 1.0) * 255.0 + 0.5) / 256.0, 0.5)).r;
}

/** 4. LUT 3D rangée en tranches N × N côte à côte (document/lut.ts) : trilinéaire. */
vec3 co_lut(vec3 c) {
  float n = u_lutSize.y;
  vec3 s = clamp(c, 0.0, 1.0) * (n - 1.0);
  float b0 = floor(s.b);
  float b1 = min(b0 + 1.0, n - 1.0);
  float y = (s.g + 0.5) / n;
  vec3 a = texture(u_lut, vec2((s.r + 0.5 + b0 * n) / (n * n), y)).rgb;
  vec3 b = texture(u_lut, vec2((s.r + 0.5 + b1 * n) / (n * n), y)).rgb;
  return mix(a, b, s.b - b0);
}

void main() {
  vec4 src = texture(u_input, v_uv);
  vec3 lin = max(src.rgb, vec3(0.0));
  if (u_useHsl) lin = max(co_hsl(lin), vec3(0.0));
  lin = co_balance(lin);

  // Valeurs encodées pour les courbes, la LUT et le noir et blanc ; l'excédent HDR suit à part.
  vec3 excess = max(lin - 1.0, vec3(0.0));
  vec3 d = cfx_linear_to_srgb(min(lin, vec3(1.0)));

  if (u_useCurves) {
    d = vec3(co_curve(u_curve, d.r), co_curve(u_curve, d.g), co_curve(u_curve, d.b));
    d = vec3(co_curve(u_curveR, d.r), co_curve(u_curveG, d.g), co_curve(u_curveB, d.b));
  }

  // Sans LUT, le moteur lie une texture noire 1×1.
  if (u_lutSize.y > 1.5 && u_lutAmount > 0.0) d = mix(d, co_lut(d), u_lutAmount * 0.01);

  if (u_mono != 0 && u_monoAmount > 0.0) {
    float y = cfx_luma(cfx_srgb_to_linear(d));
    vec3 m = u_mono == 1
      ? cfx_linear_to_srgb(vec3(y))
      : cfx_linear_to_srgb(texture(u_monoGradient, vec2(cfx_linear_to_srgb(vec3(y)).x, 0.5)).rgb);
    d = mix(d, m, u_monoAmount * 0.01);
    excess *= 1.0 - u_monoAmount * 0.01;
  }

  outColor = vec4(cfx_srgb_to_linear(clamp(d, 0.0, 1.0)) + excess, src.a);
}
