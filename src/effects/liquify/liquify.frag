// Fluidité : lit le champ de déplacement et échantillonne l'entrée décalée.
// u_field : RG = déplacement en pixels de l'image pleine résolution, B = gel.
// Uniforms automatiques : u_intensity (float), u_showFrozen (bool, faux à l'export).

uniform sampler2D u_field;

void main() {
  vec4 f = texture(u_field, v_uv);
  // px image → px de l'entrée (× u_pxScale) → uv.
  vec2 d = f.rg * u_intensity * u_pxScale / u_inputSize;
  vec4 c = texture(u_input, clamp(v_uv + d, vec2(0.0), vec2(1.0)));
  if (u_showFrozen && f.b > 0.004) {
    // Hachures noir / blanc à 45°, épaisseur constante à l'écran.
    vec2 p = gl_FragCoord.xy;
    float stripe = step(0.5, fract((p.x + p.y) / 12.0));
    c.rgb = mix(c.rgb, vec3(stripe), 0.45 * clamp(f.b, 0.0, 1.0));
  }
  outColor = c;
}
