// Flous directionnels, passe répétée 2 fois (N échantillons au pas 1/N puis
// au pas 1/N² → boîte de N², plan.ts). Décalages centrés : l'image ne glisse pas.
//   0 mouvement : translation de u_motionPx (px de rendu) au total
//   1 zoom      : mise à l'échelle autour du centre, facteur exp(u_range · o)
//   2 rotation  : rotation autour du centre, angle u_range · o (radians)
// Repère en px de rendu, pour que la rotation reste circulaire.

uniform int u_kind;
uniform vec2 u_motionPx;
uniform vec2 u_centerPx;
uniform float u_range;
uniform int u_taps;   // ≤ 16
uniform float u_step; // fraction de l'étendue totale

void main() {
  vec2 P = v_uv * u_resolution;
  vec2 lo = 0.5 * u_texel;
  vec2 hi = 1.0 - lo;
  float mid = 0.5 * float(u_taps - 1);
  vec2 d = P - u_centerPx;
  vec4 acc = vec4(0.0);
  for (int i = 0; i < 16; i++) {
    if (i >= u_taps) break;
    float o = (float(i) - mid) * u_step;
    vec2 q;
    if (u_kind == 0) {
      q = P + u_motionPx * o;
    } else if (u_kind == 1) {
      q = u_centerPx + d * exp(u_range * o);
    } else {
      float a = u_range * o;
      float c = cos(a);
      float s = sin(a);
      q = u_centerPx + vec2(d.x * c - d.y * s, d.x * s + d.y * c);
    }
    vec4 t = texture(u_previous, clamp(q * u_texel, lo, hi));
    acc += vec4(t.rgb * t.a, t.a);
  }
  acc /= float(u_taps);
  outColor = acc.a > 1e-6 ? vec4(acc.rgb / acc.a, acc.a) : vec4(0.0);
}
