// Code commun aux passes du tramage (préfixé aux deux shaders).
// Domaine de tramage : lumière linéaire, ou sRGB encodé si u_perceptual.
// Même logique côté Rust : src-tauri/src/cpu/ops/dither_error_diffusion.rs.

vec3 toDomain(vec3 lin) { return u_perceptual ? cfx_linear_to_srgb(lin) : lin; }
vec3 fromDomain(vec3 v) { return u_perceptual ? cfx_srgb_to_linear(v) : v; }

// Seuil et contraste dans le domaine, puis retour en linéaire, borné à 0..1.
// Par défaut (seuil 0,5, contraste 1) : identité.
vec3 prepTone(vec3 lin) {
  vec3 v = toDomain(clamp(lin, 0.0, 1.0));
  v = clamp((v - u_threshold) * u_contrast + 0.5, 0.0, 1.0);
  return fromDomain(v);
}
