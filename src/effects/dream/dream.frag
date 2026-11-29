// Rêve : diffusion (Orton), halo chaud des lumières, voile pastel, contraste
// adouci et virage ombres / hautes lumières. En lumière linéaire.
// u_previous = image floutée (pyramide gaussienne, ou l'image si flou nul).
// Uniforms automatiques : u_douceur, u_brume, u_halo, u_seuil (float),
// u_couleurHalo, u_couleurVoile, u_ombres, u_lumieres (vec3 linéaire),
// u_voile, u_contraste, u_saturation, u_virage (float).

const float PIVOT = 0.18;

void main() {
  vec4 src = texture(u_input, v_uv);
  vec3 o = src.rgb;
  vec3 b = texture(u_previous, v_uv).rgb;

  // Brume : les détails fondent dans le flou.
  vec3 c = mix(o, b, u_brume);
  // Diffusion façon Orton : le flou éclaire l'image en « écran » (borné à 1 pour
  // le produit, les hautes lumières HDR restent).
  vec3 g = b * u_douceur;
  c = c + g * (1.0 - min(c, 1.0));
  // Halo : ce qui dépasse le seuil dans le flou rayonne, teinté.
  float bl = cfx_luma(b);
  float over = max(bl - u_seuil, 0.0) / max(bl, 1e-4);
  c += b * over * u_halo * u_couleurHalo;

  // Contraste « log » autour du gris moyen, adouci.
  c = PIVOT * pow(max(c, 1e-6) / PIVOT, vec3(u_contraste));

  // Couleur en OKLab : saturation puis virage ombres / hautes lumières.
  vec3 lab = cfx_linear_to_oklab(max(c, 0.0));
  lab.yz *= u_saturation;
  float ws = 1.0 - smoothstep(0.15, 0.6, lab.x);
  float wh = smoothstep(0.45, 0.95, lab.x);
  vec2 ts = cfx_linear_to_oklab(u_ombres).yz;
  vec2 th = cfx_linear_to_oklab(u_lumieres).yz;
  lab.yz += (ws * ts + wh * th) * u_virage;
  c = max(cfx_oklab_to_linear(lab), 0.0);

  // Voile : les noirs se lèvent vers une couleur (rendu pastel, « délavé »).
  c = c * (1.0 - u_voile) + u_couleurVoile * u_voile;

  outColor = vec4(c, src.a);
}
