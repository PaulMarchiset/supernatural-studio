// Texte : la boîte de texte (couverture) posée sur l'image, tournée autour de
// son ancre (Position), dans la couleur choisie.
//
// Uniforms automatiques : u_position (uv), u_couleur (linéaire), u_ombre.
// Calculés (texture.ts) : u_box (taille de la boîte, px image), u_anchor
// (ancre dans la boîte, px image), u_rot (radians).

uniform sampler2D u_glyphs;
uniform vec2 u_box;
uniform vec2 u_anchor;
uniform float u_rot;

float coverage(vec2 rel) {
  float c = cos(u_rot), s = sin(u_rot);
  vec2 q = mat2(c, -s, s, c) * rel + u_anchor;
  vec2 uv = q / max(u_box, vec2(1.0));
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return 0.0;
  return texture(u_glyphs, uv).r;
}

void main() {
  vec4 base = texture(u_input, v_uv);
  vec2 rel = (v_uv - u_position) * u_imageSize;
  // Ombre portée douce, décalée vers le bas à droite (en px image, proportionnelle au texte).
  float sh = 0.0;
  if (u_ombre > 0.0) {
    vec2 off = vec2(0.04, 0.06) * u_box.y;
    for (int i = 0; i < 9; i++) {
      vec2 j = vec2(float(i % 3) - 1.0, float(i / 3) - 1.0) * 0.03 * u_box.y;
      sh += coverage(rel - off - j);
    }
    sh = sh / 9.0 * u_ombre;
  }
  float a = coverage(rel);
  vec3 col = base.rgb * (1.0 - sh * 0.85);
  col = mix(col, u_couleur, a);
  outColor = vec4(col, max(base.a, max(a, sh)));
}
