// Passe 2 : formes nettes et anticrénelées dans les tuiles retenues.
// Géométrie en px de l'image pleine résolution ; anticrénelage = 1 px de rendu.
// Chaque pixel évalue sa tuile et ses 8 voisines : pas de couture entre
// tuiles jointives (espacement 0, forme à 100 %).

uniform sampler2D u_tileTex;  // cols × rows, couleur moyenne de chaque tuile

float sdBox(vec2 q, vec2 h) {
  vec2 d = abs(q) - h;
  return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
}

/** Distance signée à la forme centrée de demi-taille s (px image). */
float shapeSd(vec2 q, float s) {
  if (u_shape == 1 || u_shape == 2) {
    if (u_shape == 2) q = vec2(q.x - q.y, q.x + q.y) * 0.70710678;
    float w = s * u_armWidth;
    return min(sdBox(q, vec2(s, w)), sdBox(q, vec2(w, s)));
  }
  if (u_shape == 3) return length(q) - s;
  if (u_shape == 4) return (abs(q.x) + abs(q.y) - s) * 0.70710678;
  return sdBox(q, vec2(s));
}

bool keepTile(vec4 avg) {
  if (avg.a < 0.01) return false;
  if (u_keep == 2) return true;
  float l = cfx_linear_to_srgb(vec3(max(cfx_luma(avg.rgb), 0.0))).r;
  return u_keep == 0 ? l < u_threshold : l >= u_threshold;
}

void main() {
  vec4 base = u_background == 0 ? texture(u_input, v_uv) : u_background == 1 ? vec4(u_bgColor, 1.0) : vec4(0.0);
  ivec2 grid = textureSize(u_tileTex, 0);
  vec2 pitch = u_imageSize / vec2(grid);
  vec2 p = v_uv * u_imageSize;
  ivec2 t0 = ivec2(floor(p / pitch));
  float aaPx = 1.0 / max(u_pxScale, 1e-4);
  vec2 tileHalf = max(0.5 * pitch - 0.5 * u_spacing, vec2(0.0));
  float s = u_shapeSize * min(tileHalf.x, tileHalf.y);

  vec3 acc = vec3(0.0);
  float cov = 0.0;
  for (int dy = -1; dy <= 1; dy++) {
    for (int dx = -1; dx <= 1; dx++) {
      ivec2 t = t0 + ivec2(dx, dy);
      if (any(lessThan(t, ivec2(0))) || any(greaterThanEqual(t, grid))) continue;
      vec4 avg = texelFetch(u_tileTex, t, 0);
      if (!keepTile(avg)) continue;
      vec2 q = p - (vec2(t) + 0.5) * pitch;
      float d = shapeSd(q, s);
      if (u_invert) d = max(sdBox(q, tileHalf), -d);
      float c = clamp(0.5 - d / aaPx, 0.0, 1.0);
      if (c <= 0.0) continue;
      acc += c * (u_fill == 1 ? max(avg.rgb, 0.0) : u_color);
      cov += c;
    }
  }

  float a = min(cov, 1.0);
  if (a <= 0.0) {
    outColor = base;
    return;
  }
  vec3 col = acc / cov;
  float oa = a + base.a * (1.0 - a);
  outColor = vec4((col * a + base.rgb * base.a * (1.0 - a)) / oa, oa);
}
