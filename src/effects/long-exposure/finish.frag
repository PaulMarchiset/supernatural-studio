// Pose longue — résultat : moyenne, hautes lumières gardées, gain, mélange.
//
// u_acc : moyenne prémultipliée (passe « acc »).
// u_previous : sortie de la passe « hautes lumières » quand u_hautesLumieres > 0.
// Hautes lumières : l'excès au-dessus du seuil est sommé (× u_neff, nombre effectif
// de copies) au lieu d'être moyenné, borné par l'excès le plus fort vu sur la trajectoire.

uniform sampler2D u_acc;
uniform float u_neff;

void main() {
  ivec2 px = ivec2(gl_FragCoord.xy);
  vec4 orig = texture(u_input, v_uv);
  vec4 a = texelFetch(u_acc, px, 0);
  vec3 rgb = a.a > 1e-6 ? a.rgb / a.a : vec3(0.0);

  float keep = u_hautesLumieres / 100.0;
  if (keep > 0.0) {
    vec4 h = texelFetch(u_previous, px, 0);
    float L = cfx_luma(h.rgb);
    if (L > 1e-6) {
      float bounded = min(u_neff * L, max(h.a, L));
      rgb += keep * h.rgb * (bounded / L - 1.0) / max(a.a, 1e-6);
    }
  }

  rgb *= exp2(u_gain);
  outColor = mix(orig, vec4(rgb, a.a), u_melange / 100.0);
}
