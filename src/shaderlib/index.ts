// Bibliothèque GLSL commune, injectée par le moteur dans le prélude de chaque
// passe d'effet. Les effets peuvent aussi importer ces chaînes directement.
// Toutes les fonctions sont préfixées `cfx_` pour éviter les collisions.

export const GLSL_COLOR = /* glsl */ `
float cfx_luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

vec3 cfx_linear_to_srgb(vec3 c) {
  c = max(c, 0.0);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}
vec3 cfx_srgb_to_linear(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c));
}

vec3 cfx_linear_to_oklab(vec3 c) {
  vec3 lms = mat3(0.4122214708, 0.2119034982, 0.0883024619,
                  0.5363325363, 0.6806995451, 0.2817188376,
                  0.0514459929, 0.1073969566, 0.6299787005) * c;
  lms = sign(lms) * pow(abs(lms), vec3(1.0 / 3.0));
  return mat3(0.2104542553, 1.9779984951, 0.0259040371,
              0.7936177850, -2.4285922050, 0.7827717662,
              -0.0040720468, 0.4505937099, -0.8086757660) * lms;
}
vec3 cfx_oklab_to_linear(vec3 lab) {
  vec3 lms = mat3(1.0, 1.0, 1.0,
                  0.3963377774, -0.1055613458, -0.0894841775,
                  0.2158037573, -0.0638541728, -1.2914855480) * lab;
  lms = lms * lms * lms;
  return mat3(4.0767416621, -1.2684380046, -0.0041960863,
              -3.3077115913, 2.6097574011, -0.7034186147,
              0.2309699292, -0.3413193965, 1.7076147010) * lms;
}
`

export const GLSL_HASH = /* glsl */ `
// Hash entier (pcg) → float 0..1, stable entre aperçu et export si on hash des coordonnées image.
uint cfx_pcg(uint v) { uint s = v * 747796405u + 2891336453u; uint w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u; return (w >> 22u) ^ w; }
float cfx_hash(vec2 p) { uvec2 q = uvec2(ivec2(floor(p)) + 32768); return float(cfx_pcg(q.x ^ cfx_pcg(q.y))) / 4294967295.0; }
`

export const GLSL_STDLIB = GLSL_COLOR + GLSL_HASH
