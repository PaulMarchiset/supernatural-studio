// Déformation : l'image est décalée par un champ de bruit lisse, à grandes
// bosses, qui évolue dans le temps (façon « Turbulent Displace »).
//
// Uniforms automatiques : u_style (0 turbulent, 1 bombé, 2 fluide), u_amount,
// u_size, u_detail, u_horizontal, u_vertical, u_pin, u_speed, u_evolution, u_seed.
// Uniforms calculés (warp.ts) : voir ci-dessous.
//
// Tout est calculé en pixels de l'image pleine résolution : la déformation est
// la même en aperçu et à l'export.

uniform float u_amp;      // déplacement maximal (px image)
uniform float u_cell;     // taille d'une bosse (px image)
uniform float u_z;        // position du bruit dans le temps
uniform int u_octaves;    // 1..4
uniform float u_edge;     // largeur de la zone fixe près des bords (px image, 0 = aucune)
uniform vec2 u_axes;      // part horizontale / verticale du déplacement

vec3 wp_grad(ivec3 c, uint s) {
  uint h = cfx_pcg(uint(c.x & 0x7fffffff) + cfx_pcg(uint(c.y & 0x7fffffff) + cfx_pcg(uint(c.z & 0x7fffffff) + s)));
  return vec3(float(h & 1023u), float((h >> 10u) & 1023u), float((h >> 20u) & 1023u)) * (2.0 / 1023.0) - 1.0;
}

// Bruit de gradient 3D (Perlin, interpolation quintique), environ -1..1.
float wp_noise(vec3 p, uint s) {
  vec3 i = floor(p);
  vec3 f = p - i;
  vec3 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  ivec3 c = ivec3(i);
  float n000 = dot(wp_grad(c, s), f);
  float n100 = dot(wp_grad(c + ivec3(1, 0, 0), s), f - vec3(1.0, 0.0, 0.0));
  float n010 = dot(wp_grad(c + ivec3(0, 1, 0), s), f - vec3(0.0, 1.0, 0.0));
  float n110 = dot(wp_grad(c + ivec3(1, 1, 0), s), f - vec3(1.0, 1.0, 0.0));
  float n001 = dot(wp_grad(c + ivec3(0, 0, 1), s), f - vec3(0.0, 0.0, 1.0));
  float n101 = dot(wp_grad(c + ivec3(1, 0, 1), s), f - vec3(1.0, 0.0, 1.0));
  float n011 = dot(wp_grad(c + ivec3(0, 1, 1), s), f - vec3(0.0, 1.0, 1.0));
  float n111 = dot(wp_grad(c + ivec3(1, 1, 1), s), f - vec3(1.0, 1.0, 1.0));
  vec4 x = mix(vec4(n000, n010, n001, n011), vec4(n100, n110, n101, n111), u.x);
  vec2 y = mix(x.xz, x.yw, u.y);
  return mix(y.x, y.y, u.z);
}

// Déplacement d'une octave, sans unité (environ -1..1 par axe).
vec2 wp_octave(vec3 p, uint s) {
  if (u_style == 0) {
    // Turbulent : deux bruits indépendants, un par axe.
    return vec2(wp_noise(p, s), wp_noise(p + vec3(31.41, 17.23, 7.77), s ^ 0xB5297A4Du)) * 1.6;
  }
  // Bombé : le long du gradient (les bosses gonflent) ; Fluide : perpendiculaire (tourbillons).
  const float e = 0.05;
  vec2 g = vec2(
    wp_noise(p + vec3(e, 0.0, 0.0), s) - wp_noise(p - vec3(e, 0.0, 0.0), s),
    wp_noise(p + vec3(0.0, e, 0.0), s) - wp_noise(p - vec3(0.0, e, 0.0), s)
  ) / (2.0 * e);
  g *= 0.4;
  return u_style == 1 ? g : vec2(g.y, -g.x);
}

// Somme des octaves : chaque octave deux fois plus fine, deux fois plus faible,
// et qui évolue un peu plus vite que la précédente.
vec2 wp_field(vec2 q) {
  vec3 p = vec3(q / u_cell, u_z);
  uint seed = uint(u_seed & 0x7fffffff) * 747796405u + 1013904223u;
  vec2 acc = vec2(0.0);
  float amp = 1.0;
  float norm = 0.0;
  float f = 1.0;
  for (int o = 0; o < 4; o++) {
    if (o >= u_octaves) break;
    vec3 po = vec3(p.xy * f + vec2(float(o) * 13.7, float(o) * 29.3), p.z * (1.0 + 0.5 * float(o)));
    acc += amp * wp_octave(po, seed + uint(o) * 0x9E3779B9u);
    norm += amp;
    amp *= 0.5;
    f *= 2.0;
  }
  return acc / norm;
}

void main() {
  float px = max(u_pxScale, 1e-6);
  vec2 img = u_inputSize / px;      // taille de l'image en px image
  vec2 q = v_uv * img;              // centre du pixel en px image
  vec2 d = clamp(wp_field(q), vec2(-1.0), vec2(1.0)) * u_amp * u_axes;
  if (u_edge > 0.0) {
    // Bords fixes : la déformation s'éteint près du cadre (rien n'entre de l'extérieur).
    float m = min(min(q.x, img.x - q.x), min(q.y, img.y - q.y));
    d *= smoothstep(0.0, 1.0, m / u_edge);
  }
  vec2 uv = clamp((q + d) / img, vec2(0.0), vec2(1.0));
  outColor = texture(u_input, uv);
}
