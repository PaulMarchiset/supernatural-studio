// Passe 1 : grille d'analyse de taille fixe (voir analysisGrid). Moyenne de la
// luminance linéaire sur la cellule, puis encodage sRGB (détection perceptuelle).
// Alpha 0 : tant que l'op Rust n'a pas répondu, le moteur transmet cette image
// telle quelle à la passe suivante, qui n'y verra donc aucun point valide.

void main() {
  vec2 cell = u_inputSize / u_resolution;
  ivec2 taps = clamp(ivec2(ceil(cell)), ivec2(1), ivec2(8));
  float sum = 0.0;
  for (int y = 0; y < 8; y++) {
    if (y >= taps.y) break;
    for (int x = 0; x < 8; x++) {
      if (x >= taps.x) break;
      vec2 o = (vec2(float(x), float(y)) + 0.5) / vec2(taps) - 0.5;
      sum += cfx_luma(texture(u_input, v_uv + o * u_texel).rgb);
    }
  }
  float l = max(sum / float(taps.x * taps.y), 0.0);
  outColor = vec4(cfx_linear_to_srgb(vec3(l)).r, 0.0, 0.0, 0.0);
}
