// Rotation d'anneaux : un système d'anneaux par itération (u_iteration =
// indice du centre). Chaque système découpe son disque (forme de rayon
// u_sysRadius) en u_sysRings anneaux ; l'anneau k (0 = centre) montre
// u_previous tourné autour du centre de déphasage_k + vitesse_k × temps.
// Hors du disque, u_previous est recopié (ombre portée en option). Calculs en
// pixels de l'image pleine résolution : identiques en aperçu et à l'export.
//
// Uniforms automatiques : u_forme (0 cercle, 1 carré, 2 polygone, 3 étoile,
// 4 glyphe, 5 svg), u_sommets, u_creux, u_profil (0 homothétie, 1 distance),
// u_formeAngle, u_angle, u_pas, u_mouvement (0 aléatoire, 1 alterné,
// 2 dégradé), u_vitesse, u_temps, u_lecture, u_ombre, u_ombreLargeur,
// u_bord (0 étirer, 1 miroir, 2 vide).

uniform sampler2D u_shapeSdf; // SDF du glyphe / SVG en unités de forme, négatif dedans
uniform float u_sdfDomain;     // la texture couvre [-u_sdfDomain, u_sdfDomain]²
uniform float u_sdfDepth;      // profondeur maximale de la forme (unités), > 0
uniform vec2 u_sysCentre;      // centre du système (uv)
uniform float u_sysRadius;     // rayon extérieur (px image)
uniform int u_sysRings;        // nombre d'anneaux (0 = système absent)
uniform int u_sysSeed;

const float PI = 3.14159265358979;

mat2 rot(float a) {
  float c = cos(a), s = sin(a);
  return mat2(c, s, -s, c);
}

// Angle replié dans [0, π/n], 0 = pointe vers le haut (y vers le bas).
float foldAngle(vec2 p, float n) {
  float sector = 2.0 * PI / n;
  float a = mod(atan(p.x, -p.y), sector);
  return min(a, sector - a);
}

// Rayon du contour d'une étoile (pointes à 1, creux à k) dans la direction φ.
float starRadius(float phi, float n, float k) {
  float h = PI / n;
  float ey = k * sin(h);
  float ex = k * cos(h) - 1.0;
  return ey / (cos(phi) * ey - sin(phi) * ex);
}

// Distance signée exacte à l'étoile de rayon 1.
float sdStar(vec2 p, float n, float k) {
  float phi = foldAngle(p, n);
  vec2 q = length(p) * vec2(cos(phi), sin(phi));
  float h = PI / n;
  vec2 e = vec2(k * cos(h) - 1.0, k * sin(h));
  vec2 w = q - vec2(1.0, 0.0);
  float t = clamp(dot(w, e) / dot(e, e), 0.0, 1.0);
  float d = length(w - e * t);
  return (e.x * w.y - e.y * w.x) > 0.0 ? -d : d;
}

float sdSquare(vec2 p) {
  vec2 d = abs(p) - 1.0;
  return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
}

float sdTexture(vec2 q) {
  float e = u_sdfDomain * 0.999;
  vec2 c = clamp(q, -e, e);
  float d = textureLod(u_shapeSdf, c / (2.0 * u_sdfDomain) + 0.5, 0.0).r;
  return d + length(q - c);
}

// Distance signée d (unités de forme) → coordonnée radiale en px : 0 au plus
// profond de la forme, R sur son contour.
float fromDistance(float d, float depth, float R) {
  return d < 0.0 ? R * (1.0 + d / max(depth, 1e-3)) : R * (1.0 + d);
}

// Coordonnée radiale (px) du point rel (px depuis le centre) : les niveaux
// sont les contours des anneaux, R = bord extérieur du système.
float radial(vec2 rel, float R) {
  vec2 p = rot(-radians(u_formeAngle)) * rel;
  float n = float(max(u_sommets, 3));
  if (u_forme == 0) return length(p);
  if (u_forme == 1) {
    if (u_profil == 0) return max(abs(p.x), abs(p.y));
    return fromDistance(sdSquare(p / R), 1.0, R);
  }
  if (u_forme == 2 || u_forme == 3) {
    float k = u_forme == 2 ? cos(PI / n) : clamp(u_creux, 0.02, 0.98);
    if (u_profil == 0) return length(p) / starRadius(foldAngle(p, n), n, k);
    return fromDistance(sdStar(p / R, n, k), -sdStar(vec2(0.0), n, k), R);
  }
  return fromDistance(sdTexture(p / R), u_sdfDepth, R);
}

float ringHash(int k, uint salt) {
  uint v = cfx_pcg(uint(k) ^ cfx_pcg(uint(max(u_sysSeed, 0)) * 3u + salt));
  return float(v) / 4294967295.0;
}

// Angle (radians) de l'anneau k au temps t : déphasage + vitesse propre × t.
float ringAngle(int k, float N, float t) {
  float speed;
  if (u_mouvement == 1) speed = (k & 1) == 0 ? u_vitesse : -u_vitesse;
  else if (u_mouvement == 2) speed = u_vitesse * float(k + 1) / N;
  else speed = u_vitesse * (ringHash(k, 0u) < 0.5 ? -1.0 : 1.0) * (0.3 + 0.7 * ringHash(k, 1u));
  return radians(u_angle + u_pas * float(k) + speed * t);
}

vec4 sampleRotated(vec2 rel, float angle) {
  vec2 q = u_sysCentre + (rot(angle) * rel) / u_imageSize;
  if (u_bord == 1) q = 1.0 - abs(1.0 - mod(q, 2.0));
  else if (u_bord == 2 && (q.x < 0.0 || q.y < 0.0 || q.x > 1.0 || q.y > 1.0)) return vec4(0.0);
  return textureLod(u_previous, clamp(q, 0.0, 1.0), 0.0);
}

// Ombre portée par ce qui est à l'intérieur, à la distance d (px) du bord intérieur.
float shade(float d) {
  return 1.0 - u_ombre * exp(-max(d, 0.0) / max(u_ombreLargeur, 1e-3));
}

// Couleur de l'anneau k (k ≥ N : hors du disque) au rayon rho.
vec4 ringColor(float k, float N, float w, float rho, vec2 rel, vec4 prev, float t) {
  if (k >= N) return vec4(prev.rgb * shade(rho - N * w), prev.a);
  vec4 c = sampleRotated(rel, ringAngle(int(k), N, t));
  if (k >= 1.0) c.rgb *= shade(rho - k * w);
  return c;
}

void main() {
  vec4 prev = texture(u_previous, v_uv);
  if (u_sysRings <= 0 || u_sysRadius <= 0.0) {
    outColor = prev;
    return;
  }
  float R = u_sysRadius;
  float N = float(u_sysRings);
  float w = R / N;
  vec2 rel = (v_uv - u_sysCentre) * u_imageSize;
  float rho = radial(rel, R);
  float x = rho / w;
  float fw = fwidth(x);
  // Au-delà de l'ombre et de l'anticrénelage : rien à faire.
  if (x > N + 1.0 && (u_ombre <= 0.0 || rho - R > 8.0 * u_ombreLargeur)) {
    outColor = prev;
    return;
  }
  float t = u_temps + (u_lecture ? u_time : 0.0);
  float k = min(floor(x), N);
  float f = x - floor(x);
  vec4 col = ringColor(k, N, w, rho, rel, prev, t);
  // Anticrénelage : part de l'empreinte du pixel sur l'anneau voisin.
  if (k < N || x < N + 1.0) {
    float m = clamp(0.5 - min(f, 1.0 - f) / max(fw, 1e-6), 0.0, 0.5);
    float j = f < 0.5 ? k - 1.0 : k + 1.0;
    if (m > 0.0 && j >= 0.0) col = mix(col, ringColor(j, N, w, rho, rel, prev, t), m);
  }
  outColor = col;
}
