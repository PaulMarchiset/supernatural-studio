// Passe 1 (diffusion d'erreur seulement) : moyenne de l'entrée sur chaque
// « pixel » de tramage → grille envoyée à l'opération Rust. Passe désactivée
// hors diffusion (`enabled`).

void main() {
  // Pixels d'entrée couverts par une cellule de la grille.
  vec2 cell = u_inputSize / u_resolution;
  ivec2 taps = clamp(ivec2(ceil(cell)), ivec2(1), ivec2(16));
  vec4 sum = vec4(0.0);
  for (int y = 0; y < 16; y++) {
    if (y >= taps.y) break;
    for (int x = 0; x < 16; x++) {
      if (x >= taps.x) break;
      vec2 o = (vec2(float(x), float(y)) + 0.5) / vec2(taps) - 0.5;
      sum += texture(u_input, v_uv + o * u_texel);
    }
  }
  vec4 c = sum / float(taps.x * taps.y);
  outColor = vec4(prepTone(c.rgb), c.a);
}
