// Verre cannelé — déplacement par bandes (miroir JS : glass.ts).
// Uniforms automatiques : u_profile (0 dent de scie, 1 triangle, 2 sinus,
// 3 lentille), u_direction (0 le long, 1 en travers), u_alternate,
// u_dispersion (%), u_highlight, u_shadow.
// Uniforms calculés (glass.ts, geometry) : centre, t, n, largeur de bande,
// décalage de phase total, force et largeur du reflet, en px de rendu.

uniform vec2 u_center;
uniform vec2 u_t;
uniform vec2 u_n;
uniform float u_bandPx;
uniform float u_shift;
uniform float u_amountPx;
uniform float u_hlPx;

const float TAU = 6.2831853;
const float LENS_K = 0.9;

// Profil : f ∈ [0, 1] → déplacement normalisé ∈ [-1, 1].
float profileValue(float f) {
  float u = clamp(f, 0.0, 1.0);
  float x = 2.0 * u - 1.0;
  if (u_profile == 1) return 1.0 - 2.0 * abs(x);
  if (u_profile == 2) return -cos(TAU * u);
  if (u_profile == 3) return x * sqrt(1.0 - LENS_K) / sqrt(1.0 - LENS_K * x * x);
  return x;
}

float bandSign(float k) {
  return (u_alternate && mod(k, 2.0) > 0.5) ? -1.0 : 1.0;
}

vec2 uvAt(vec2 q) {
  vec2 lo = 0.5 * u_texel;
  return clamp(q * u_texel, lo, 1.0 - lo);
}

// Couleur vue à travers la bande k au point P, en position f de cette bande.
vec4 through(vec2 P, float k, float f) {
  float d = profileValue(f) * bandSign(k);
  vec2 dir = u_direction == 1 ? u_n : u_t;
  vec2 o = dir * (d * u_amountPx);
  vec4 c = texture(u_previous, uvAt(P + o));
  if (u_dispersion > 0.0) {
    float s = u_dispersion / 100.0;
    c.r = texture(u_previous, uvAt(P + o * (1.0 + s))).r;
    c.b = texture(u_previous, uvAt(P + o * (1.0 - s))).b;
  }
  float u = clamp(f, 0.0, 1.0);
  if (u_shadow > 0.0) {
    float x = u_profile == 0 ? u : 2.0 * u - 1.0;
    c.rgb *= 1.0 - u_shadow * x * x;
  }
  if (u_highlight > 0.0) {
    float e = (u_profile == 0 ? u : min(u, 1.0 - u)) * u_bandPx;
    c.rgb += u_highlight * (1.0 - smoothstep(0.0, max(u_hlPx, 0.5), e));
  }
  return c;
}

void main() {
  vec2 P = v_uv * u_resolution;
  float s = dot(P - u_center, u_n) / u_bandPx + u_shift;
  float k = floor(s);
  float f = s - k;
  vec4 col = through(P, k, f);

  // Anticrénelage : part du pixel dans sa bande, mélange avec la voisine.
  float pw = max((abs(u_n.x) + abs(u_n.y)) / u_bandPx, 1e-6);
  bool low = f < 0.5;
  float own = clamp(0.5 + (low ? f : 1.0 - f) / pw, 0.0, 1.0);
  if (own < 1.0) col = mix(through(P, low ? k - 1.0 : k + 1.0, low ? 1.0 : 0.0), col, own);

  outColor = col;
}
