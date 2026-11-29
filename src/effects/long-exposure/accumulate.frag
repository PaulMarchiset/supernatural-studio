// Pose longue — accumulation d'une tranche de ≤ 32 échantillons.
// Répétée (u_iteration) : chaque tranche ajoute sa contribution à u_previous.
//
// u_tapA / u_tapM / u_tapB : début, milieu, fin du segment, interpolés en parabole (x, y en fraction de la diagonale, angle rad, log zoom) ;
// u_tapW : poids (somme 1 sur toutes les tranches) ; u_centre : centre de rotation / zoom.
// u_mode 0 : moyenne prémultipliée (rgb·a, a).
// u_mode 1 : hautes lumières : rgb = Σ w·max(c − seuil, 0), a = max de la luminance de cet excès.

uniform vec4 u_tapA[32];
uniform vec4 u_tapM[32];
uniform vec4 u_tapB[32];
uniform float u_tapW[32];
uniform int u_tapCount;
uniform int u_mode;

vec2 sourceUv(vec4 xf, vec2 P, vec2 C, float diag) {
  vec2 d = (P - xf.xy * diag - C) * exp(-xf.w);
  float c = cos(xf.z), s = sin(xf.z);
  return (C + vec2(c * d.x + s * d.y, -s * d.x + c * d.y)) / u_inputSize;
}

void main() {
  vec2 P = v_uv * u_inputSize;
  vec2 C = u_centre * u_inputSize;
  // Diagonale de l'image en pixels de rendu (= pleine résolution × u_pxScale).
  float diag = length(u_imageSize) * u_pxScale;
  ivec2 px = ivec2(gl_FragCoord.xy);
  vec4 acc = u_iteration == 0 ? vec4(0.0) : texelFetch(u_previous, px, 0);

  // Position dans le segment : la même pour toutes les tranches d'un pixel (échantillonnage stratifié).
  float j = 0.5;
  if (u_lissage) j = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));

  // Parabole passant par début (j=0), milieu (½) et fin (1) : voir tapAt() dans trajectory.ts.
  float l0 = 2.0 * (j - 0.5) * (j - 1.0);
  float l1 = -4.0 * j * (j - 1.0);
  float l2 = 2.0 * j * (j - 0.5);

  float T = u_seuil;
  for (int i = 0; i < 32; i++) {
    if (i >= u_tapCount) break;
    vec4 xf = u_tapA[i] * l0 + u_tapM[i] * l1 + u_tapB[i] * l2;
    vec4 c = texture(u_input, sourceUv(xf, P, C, diag));
    float w = u_tapW[i];
    if (u_mode == 0) {
      acc += w * vec4(c.rgb * c.a, c.a);
    } else {
      vec3 e = max(c.rgb - T, 0.0) * c.a;
      acc.rgb += w * e;
      acc.a = max(acc.a, cfx_luma(e));
    }
  }
  outColor = acc;
}
