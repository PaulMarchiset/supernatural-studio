// Verre cannelé — flou directionnel le long des bandes (passe répétée 2 fois).
// Le déplacement étant constant le long d'une bande, flouter l'entrée avant de
// la déplacer revient à flouter dans chaque bande. Pas calculés en JS
// (glass.ts, blurTaps) : itération 0 au pas L/N, itération 1 au pas L/N² →
// boîte de N² échantillons. Moyenne en alpha prémultiplié.

uniform vec2 u_dir;    // direction des bandes, unitaire
uniform int u_taps;    // N ≤ 16
uniform float u_step;  // pas (px de rendu) de cette itération

void main() {
  vec2 P = v_uv * u_resolution;
  vec2 lo = 0.5 * u_texel;
  vec2 hi = 1.0 - lo;
  float mid = 0.5 * float(u_taps - 1);
  vec4 acc = vec4(0.0);
  for (int i = 0; i < 16; i++) {
    if (i >= u_taps) break;
    vec2 q = P + u_dir * ((float(i) - mid) * u_step);
    vec4 c = texture(u_previous, clamp(q * u_texel, lo, hi));
    acc += vec4(c.rgb * c.a, c.a);
  }
  acc /= float(u_taps);
  outColor = acc.a > 1e-6 ? vec4(acc.rgb / acc.a, acc.a) : vec4(0.0);
}
