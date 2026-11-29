// Étirement de pixels.
// Uniforms automatiques : u_origin (vec2, 0..1), u_angle (°), u_direction (int :
// 0 = bas, 1 = haut, 2 = les deux), u_reach (%), u_thickness, u_wave, u_waveLength
// (px image), u_fade (-1..1, signe = sens du fondu), u_waveSpeed (cycles/s).
//
// Repère en pixels de rendu, y vers le bas. La ligne passe par u_origin avec
// l'angle u_angle ; n est sa normale (angle 0 → n pointe vers le bas).

const float TAU = 6.2831853;

void main() {
  vec2 size = u_inputSize;
  vec2 P = v_uv * size;
  vec2 O = u_origin * size;
  float a = radians(u_angle);
  vec2 t = vec2(cos(a), sin(a));
  vec2 n = vec2(-t.y, t.x);
  float d = dot(P - O, n);
  vec4 orig = texture(u_input, v_uv);

  bool both = u_direction == 2;
  float side = u_direction == 1 ? -1.0 : 1.0;
  float sd = both ? abs(d) : d * side;

  // Longueur maximale : jusqu'au coin de l'image le plus éloigné de la ligne, côté étiré.
  vec2 corners[4] = vec2[4](vec2(0.0), vec2(size.x, 0.0), vec2(0.0, size.y), size);
  float dmax = 0.0;
  for (int i = 0; i < 4; i++) {
    float c = dot(corners[i] - O, n);
    dmax = max(dmax, both ? abs(c) : c * side);
  }
  float limit = dmax * u_reach / 100.0;
  if (sd < -0.5 || sd > limit + 0.5) {
    outColor = orig;
    return;
  }

  // Point de la ligne d'où vient le pixel, décalé le long de la ligne par l'ondulation.
  float px = u_pxScale;
  float wave = u_wave * px * sin(TAU * (sd / max(u_waveLength * px, 1.0) - u_time * u_waveSpeed));
  vec2 Q = P - n * d + t * wave;

  // Moyenne d'une bande de pixels de part et d'autre de la ligne (épaisseur).
  float th = max(u_thickness * px, 1.0);
  int count = int(clamp(ceil(th), 1.0, 16.0));
  vec4 acc = vec4(0.0);
  for (int i = 0; i < 16; i++) {
    if (i >= count) break;
    float o = (float(i) + 0.5) / float(count) - 0.5;
    acc += texture(u_input, clamp((Q + n * o * th) / size, vec2(0.0), vec2(1.0)));
  }
  vec4 col = acc / float(count);

  // Fondu entre étirement et image d'origine le long de l'étirement.
  // > 0 : étiré sur la ligne, l'image revient vers le bout.
  // < 0 : l'image d'origine sur la ligne, l'étirement apparaît vers le bout.
  float along = smoothstep(0.0, 1.0, sd / max(limit, 1.0));
  float back = u_fade >= 0.0 ? u_fade * along : -u_fade * (1.0 - along);
  col = mix(col, orig, back);

  // Bords anticrénelés : sur la ligne et au bout de la longueur.
  float edge = clamp(sd + 0.5, 0.0, 1.0) * clamp(limit - sd + 0.5, 0.0, 1.0);
  outColor = mix(orig, col, edge);
}
