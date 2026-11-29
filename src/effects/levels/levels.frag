// Niveaux en lumière linéaire.
// Uniforms automatiques (déclarés par le moteur) :
//   u_exposure, u_contrast, u_pivot, u_gamma, u_black, u_white (float)
//   u_tint (vec3 linéaire), u_channel (int : 0 = rgb, 1 = luma)

vec3 grade(vec3 c) {
  c *= exp2(u_exposure) * u_tint;
  c = max((c - u_black) / max(u_white - u_black, 1e-4), 0.0);
  // Contraste « log » autour du pivot : préserve le gris moyen.
  c = u_pivot * pow(max(c, 1e-6) / u_pivot, vec3(u_contrast));
  // Gamma appliqué sur la plage 0..1 (au-delà : extrapolation douce).
  c = pow(max(c, 0.0), vec3(1.0 / u_gamma));
  return c;
}

void main() {
  vec4 src = texture(u_input, v_uv);
  vec3 c = src.rgb;
  if (u_channel == 1) {
    float y = cfx_luma(c);
    float g = cfx_luma(grade(vec3(y)));
    c = c * (g / max(y, 1e-6));
  } else {
    c = grade(c);
  }
  outColor = vec4(c, src.a);
}
