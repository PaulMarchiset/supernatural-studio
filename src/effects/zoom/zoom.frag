// Caméra : l'image déplacée (travelling), agrandie et tournée autour d'un
// centre, avec en option un flou radial (traînée vers le centre).
//
// Uniforms automatiques : u_centre (uv), u_bord (0 étirer, 1 miroir,
// 2 répéter, 3 vide). Calculés (zoom.ts) : u_scale, u_angleRad, u_blur, u_offset.
// En pixels de l'image pleine résolution : identique en aperçu et à l'export.

uniform float u_scale;     // agrandissement (> 1 : zoom avant)
uniform float u_angleRad;  // rotation
uniform float u_blur;      // flou radial : part de la distance au centre (0 = net)
uniform vec2 u_offset;     // position de la caméra (px image)

const int BLUR_SAMPLES = 32;

vec4 zoomSample(vec2 uv) {
  if (u_bord == 1) uv = 1.0 - abs(1.0 - mod(uv, 2.0));
  else if (u_bord == 2) uv = fract(uv);
  else if (u_bord == 3 && (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0)) return vec4(0.0);
  return textureLod(u_input, clamp(uv, 0.0, 1.0), 0.0);
}

// Point source (uv) du pixel rel (px depuis le centre) pour un agrandissement s.
vec2 sourceOf(vec2 rel, float s) {
  float c = cos(u_angleRad), sn = sin(u_angleRad);
  vec2 r = mat2(c, -sn, sn, c) * rel / s;
  return u_centre + (r + u_offset) / u_imageSize;
}

void main() {
  // La caméra regarde u_offset plus loin : le pixel montre ce qui y est.
  vec2 rel = (v_uv - u_centre) * u_imageSize;
  float s = max(u_scale, 1e-4);
  if (u_blur <= 0.0) {
    outColor = zoomSample(sourceOf(rel, s));
    return;
  }
  // Traînée : échantillons répartis entre l'agrandissement courant et
  // s × (1 + flou), pondérés vers le net.
  vec4 sum = vec4(0.0);
  float wsum = 0.0;
  for (int i = 0; i < BLUR_SAMPLES; i++) {
    float k = float(i) / float(BLUR_SAMPLES - 1);
    float w = 1.0 - 0.5 * k;
    sum += zoomSample(sourceOf(rel, s * (1.0 + u_blur * k))) * w;
    wsum += w;
  }
  outColor = sum / wsum;
}
