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
// 2 dégradé, 3 courbe), u_ecart, u_courbeVitesse (table de la courbe), u_vitesse, u_tours, u_depart (0 ensemble, 1 du centre, 2 du
// bord, 3 au hasard), u_delai, u_boucle, u_dureeBoucle, u_temps, u_lecture,
// u_decentrage, u_decentrageAngle, u_morceaux, u_desordre, u_ombre,
// u_ombreLargeur, u_lumiere, u_portee, u_bord (0 étirer, 1 miroir, 2 vide).
// Mouvement et décentrage : miroirs de ringTurn / boundaryOffset (systems.ts).

uniform sampler2D u_shapeSdf; // SDF du glyphe / SVG en unités de forme, négatif dedans
uniform float u_sdfDomain;     // la texture couvre [-u_sdfDomain, u_sdfDomain]²
uniform float u_sdfDepth;      // profondeur maximale de la forme (unités), > 0
uniform vec2 u_sysCentre;      // centre du système (uv)
uniform float u_sysRadius;     // rayon extérieur (px image)
uniform int u_sysRings;        // nombre d'anneaux (0 = système absent)
uniform int u_sysSeed;
uniform float u_loop;          // longueur de la boucle (s), 0 = sans boucle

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

// Instant de départ (s) de l'anneau k, délai d entre deux anneaux.
float ringStart(int k, float N, float d) {
  if (u_depart == 1) return float(k) * d;
  if (u_depart == 2) return (N - 1.0 - float(k)) * d;
  if (u_depart == 3) return ringHash(k, 2u) * (N - 1.0) * d;
  return 0.0;
}

// Facteur propre de l'anneau k (signe et part de la vitesse / des tours).
// Miroir de ringFactor (systems.ts).
float ringFactor(int k, float N) {
  if (u_mouvement == 1) return (k & 1) == 0 ? 1.0 : -1.0;
  if (u_mouvement == 2) return float(k + 1) / N;
  if (u_mouvement == 3) {
    // Courbe : x = place de l'anneau (0 centre, 1 bord), y 0..1 → -1..1.
    float x = N > 1.0 ? float(k) / (N - 1.0) : 0.0;
    return 2.0 * texture(u_courbeVitesse, vec2((x * 255.0 + 0.5) / 256.0, 0.5)).r - 1.0;
  }
  float e = clamp(u_ecart / 100.0, 0.0, 1.0);
  return (ringHash(k, 0u) < 0.5 ? -1.0 : 1.0) * ((1.0 - e) + e * ringHash(k, 1u));
}

// Rotation (degrés) de l'anneau k au temps t. Sans boucle : vitesse × temps
// depuis son départ. En boucle : un nombre entier de tours (« Tours » × facteur)
// sur u_loop, la fin retombe sur le début ; échelonné, ces tours tiennent dans
// une fenêtre qui part du départ de l'anneau, adoucie, puis l'anneau attend.
float ringTurn(int k, float N, float t) {
  float factor = ringFactor(k, N);
  bool staggered = u_depart != 0;
  float d = max(u_delai, 0.0);
  if (u_loop > 0.0 && N > 1.0) d = min(d, 0.75 * u_loop / (N - 1.0));
  float start = ringStart(k, N, d);
  if (u_loop <= 0.0) return u_vitesse * factor * (staggered ? max(t - start, 0.0) : t);
  float want = float(u_tours) * factor;
  float turns = floor(want + 0.5);
  if (turns == 0.0 && want != 0.0) turns = sign(want);
  float phase = mod(t, u_loop);
  if (!staggered) return 360.0 * turns * phase / u_loop;
  float window = u_loop - (N - 1.0) * d;
  return 360.0 * turns * smoothstep(0.0, 1.0, (phase - start) / max(window, 1e-6));
}

// Angle (radians) de l'anneau k au temps t : déphasage + rotation propre.
float ringAngle(int k, float N, float t) {
  return radians(u_angle + u_pas * float(k) + ringTurn(k, N, t));
}

// Décentrage : centre (px depuis le centre du système) du contour j (1..N,
// N = bord extérieur). Nul au bord, maximal vers le centre : les anneaux
// restent emboîtés (pas < largeur d'un anneau) et forment un tunnel.
vec2 boundaryOffset(float j, float N) {
  float a = radians(u_decentrageAngle);
  return u_decentrage * u_sysRadius * (1.0 - j / N) * vec2(cos(a), sin(a));
}

// Niveau du point par rapport au contour j : < 0 dedans (px).
float boundaryLevel(vec2 rel, float j, float N, float w, float R) {
  return radial(rel - boundaryOffset(j, N), R) - j * w;
}

// Anneau du point : le premier contour qui le contient (N = hors du disque).
float findRing(vec2 rel, float N, float w, float R) {
  if (u_decentrage <= 0.0) return min(floor(radial(rel, R) / w), N);
  for (int j = 1; j <= 64; j++) {
    if (j > u_sysRings) break;
    if (boundaryLevel(rel, float(j), N, w, R) < 0.0) return float(j - 1);
  }
  return N;
}

// Centre de rotation de l'anneau k (px depuis le centre du système).
vec2 ringPivot(float k, float N) {
  vec2 outer = boundaryOffset(k + 1.0, N);
  return k < 1.0 ? outer : 0.5 * (outer + boundaryOffset(k, N));
}

vec4 sampleRotated(vec2 rel, vec2 pivot, float angle) {
  vec2 q = u_sysCentre + (pivot + rot(angle) * (rel - pivot)) / u_imageSize;
  if (u_bord == 1) q = 1.0 - abs(1.0 - mod(q, 2.0));
  else if (u_bord == 2 && (q.x < 0.0 || q.y < 0.0 || q.x > 1.0 || q.y > 1.0)) return vec4(0.0);
  return textureLod(u_previous, clamp(q, 0.0, 1.0), 0.0);
}

// Morceaux : l'anneau k découpé en u_morceaux arcs (qui tournent avec lui),
// chacun décalé de ± u_desordre. fw = taille d'un pixel écran en px image.
vec4 sampleRing(float k, vec2 rel, vec2 pivot, float angle, float fw) {
  int S = max(u_morceaux, 1);
  if (S == 1) return sampleRotated(rel, pivot, angle);
  vec2 local = rel - pivot;
  float sector = 2.0 * PI / float(S);
  float sp = mod(atan(local.y, local.x) - angle, 2.0 * PI) / sector;
  float i = floor(sp);
  float f = sp - i;
  float jit = radians(u_desordre) * 2.0;
  int ki = int(k) * 97;
  vec4 c = sampleRotated(rel, pivot, angle + jit * (ringHash(ki + int(i), 3u) - 0.5));
  // Anticrénelage du bord entre deux morceaux.
  float edge = min(f, 1.0 - f) * sector * length(local);
  float m = clamp(0.5 - edge / max(fw, 1e-6), 0.0, 0.5);
  if (m > 0.0) {
    float n = mod(f < 0.5 ? i - 1.0 : i + 1.0, float(S));
    c = mix(c, sampleRotated(rel, pivot, angle + jit * (ringHash(ki + int(n), 3u) - 0.5)), m);
  }
  return c;
}

// Ombre sur l'anneau k (k ≥ N : l'image autour du disque), portée par ce qui
// est à l'intérieur. Sans portée : tout autour du bord intérieur ; avec une
// portée : décalée dans la direction de l'ombre (un seul côté, en croissant).
float ringShade(float k, float N, float w, float R, vec2 rel) {
  if (k < 1.0 || u_ombre <= 0.0) return 1.0;
  float width = max(u_ombreLargeur, 1e-3);
  if (u_portee > 0.0) {
    float a = radians(u_lumiere);
    float d = boundaryLevel(rel - u_portee * vec2(cos(a), sin(a)), k, N, w, R);
    return 1.0 - u_ombre * (1.0 - smoothstep(0.0, width, d));
  }
  float d = boundaryLevel(rel, k, N, w, R);
  return 1.0 - u_ombre * exp(-max(d, 0.0) / width);
}

// Couleur de l'anneau k (k ≥ N : hors du disque).
vec4 ringColor(float k, float N, float w, float R, vec2 rel, vec4 prev, float t, float fw) {
  float s = ringShade(k, N, w, R, rel);
  if (k >= N) return vec4(prev.rgb * s, prev.a);
  vec4 c = sampleRing(k, rel, ringPivot(k, N), ringAngle(int(k), N, t), fw);
  c.rgb *= s;
  return c;
}

void main() {
  vec4 prev = texture(u_previous, v_uv);
  float R = max(u_sysRadius, 1e-3);
  vec2 rel = (v_uv - u_sysCentre) * u_imageSize;
  // Taille d'un pixel écran en px image (calculée hors de tout branchement).
  float fw = fwidth(radial(rel, R));
  if (u_sysRings <= 0 || u_sysRadius <= 0.0) {
    outColor = prev;
    return;
  }
  float N = float(u_sysRings);
  float w = R / N;
  // Au-delà de l'ombre, de sa portée et de l'anticrénelage : rien à faire
  // (le contour extérieur n'est jamais décentré, les autres sont dedans).
  float reach = fw + (u_ombre > 0.0 ? 8.0 * u_ombreLargeur + u_portee : 0.0);
  if (boundaryLevel(rel, N, N, w, R) > reach) {
    outColor = prev;
    return;
  }
  float t = u_temps + (u_lecture ? u_time : 0.0);
  float k = findRing(rel, N, w, R);
  vec4 col = ringColor(k, N, w, R, rel, prev, t, fw);
  // Anticrénelage : part de l'empreinte du pixel sur l'anneau voisin, par la
  // distance au contour intérieur (k) ou extérieur (k + 1) le plus proche.
  float dIn = k >= 1.0 ? boundaryLevel(rel, k, N, w, R) : 1e9;
  float dOut = k < N ? -boundaryLevel(rel, k + 1.0, N, w, R) : 1e9;
  float d = min(dIn, dOut);
  float m = clamp(0.5 - d / max(fw, 1e-6), 0.0, 0.5);
  if (m > 0.0) col = mix(col, ringColor(dIn < dOut ? k - 1.0 : k + 1.0, N, w, R, rel, prev, t, fw), m);
  outColor = col;
}
