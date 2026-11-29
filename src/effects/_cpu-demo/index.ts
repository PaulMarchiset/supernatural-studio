// Démo du chemin CPU (mode dev uniquement) : passe GPU → opération Rust
// `example.threshold` → passe GPU. Prouve le contrat CpuPass de bout en bout.

import { defineEffect } from '../contract'

export default defineEffect({
  id: '_cpu-demo',
  name: 'Démo CPU (seuil)',
  category: 'Démo',
  devOnly: true,
  params: {
    threshold: { type: 'number', label: 'Seuil', default: 0.18, min: 0, max: 1, step: 0.001, scale: 'log' },
  },
  passes: [
    { kind: 'cpu', op: 'example.threshold', args: (p) => ({ threshold: p.threshold }) },
    {
      frag: /* glsl */ `
        void main() {
          vec4 c = texture(u_previous, v_uv);
          outColor = vec4(c.rgb * vec3(1.0, 0.85, 0.7), c.a);
        }`,
    },
  ],
})
