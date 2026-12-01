# Écrire un effet

Ce guide suffit pour ajouter un effet **sans toucher au cœur** ni aux autres
effets. Plusieurs sessions peuvent travailler en parallèle : chacune ne crée
que des fichiers dans son propre dossier.

## Ce que vous créez

```
src/effects/<id>/            ← votre dossier (id en kebab-case, ex. dither)
  index.ts                   ← export default defineEffect({...})
  *.frag                     ← shaders (importés avec ?raw)
  *.ts                       ← code JS de l'effet (LUT, textures, helpers)
src-tauri/src/cpu/ops/<id>_<nom>.rs   ← (optionnel) opérations CPU en Rust
```

Rien d'autre : l'effet est découvert automatiquement (`import.meta.glob` côté
front, `build.rs` côté Rust). **Ne modifiez aucun fichier existant.** Si le
contrat ne suffit pas, notez le besoin (voir « Quand le contrat ne suffit pas »).

## Règles d'import (vérifiées par `npm run lint`)

Un effet peut importer **uniquement** :

- `../contract` (`src/effects/contract.ts`) — types et `defineEffect` ;
- `../../lib/*` — utilitaires purs (couleur OKLab, float16, etc.) ;
- `../../shaderlib` — chaînes GLSL communes, et `shaderlib/pyramid.ts` : `gaussianPyramidPasses(σ)` renvoie les passes d'un flou gaussien rapide (pyramide ×2) à insérer dans `passes` (voir les effets Flou et Rêve) ;
- ses propres fichiers.

Jamais : un autre effet, `engine/`, `ui/`, `platform/`, `document/` (les types
utiles sont réexportés par `contract.ts`), React, `@tauri-apps/*`.

## Le contrat

```ts
import { defineEffect } from '../contract'
import frag from './mon-effet.frag?raw'

export default defineEffect({
  id: 'mon-effet',          // = nom du dossier
  name: 'Mon effet',        // affiché (français)
  category: 'Couleur',      // menu « + Effet » : Couleur, Flou, Déformation, Mouvement, Pixels, Matière, Analyse…
  description: '…',
  params: { /* schéma, ordre = ordre d'affichage */ },
  passes: [{ frag }],       // exécutées dans l'ordre ; la dernière = résultat
  textures: { /* optionnel : textures construites en JS */ },
  devOnly: false,           // true = visible seulement en `npm run tauri dev`
})
```

Le moteur rend toujours **en lumière linéaire** (RGBA16F, primaires sRGB/Rec.709,
alpha non prémultiplié). L'entrée de votre effet est tout ce qui est en dessous
dans la pile ; votre sortie est ensuite composée par le moteur avec le mode de
fusion, l'opacité et le masque du calque. **Ne gérez pas vous-même opacité,
fusion ni masque.**

### Paramètres (`params`)

Chaque clé (lettres et chiffres, camelCase : elle devient un nom GLSL) a un
schéma. Champs communs : `label`, `group?` (intertitre), `help?`, `hidden?`,
`visibleIf?: { param, equals }`.

| type       | valeur stockée                     | uniform GLSL automatique                    | animable |
|------------|------------------------------------|---------------------------------------------|----------|
| `number`   | `number` (`min`, `max`, `step?`, `unit?`, `scale?: 'log'`) | `float u_<clé>`        | oui (`animatable: true`) |
| `int`      | `number`                           | `int u_<clé>`                               | oui |
| `bool`     | `boolean`                          | `bool u_<clé>`                              | oui (en escalier) |
| `enum`     | `string` (`options: [{value,label}]`) | `int u_<clé>` = **index** de l'option    | non |
| `color`    | hex sRGB `"#rrggbb"`               | `vec3 u_<clé>` **linéaire**                 | oui (interp. OKLab) |
| `palette`  | `string[]` (hex), `maxItems?` (16) | `vec3 u_<clé>[maxItems]` linéaire + `int u_<clé>Count` | non |
| `gradient` | `{ pos, color }[]`                 | `sampler2D u_<clé>` (LUT 256×1 linéaire, échantillonner en `vec2(t, 0.5)`) | non |
| `curve`    | `[x, y][]` dans 0..1 (spline monotone) | `sampler2D u_<clé>` (table 256×1, canal r : `texture(u_<clé>, vec2((x * 255.0 + 0.5) / 256.0, 0.5)).r`) | non |
| `point`    | `[x, y]` normalisé (0,0 = haut-gauche) | `vec2 u_<clé>`                          | oui |
| `points`   | `[x, y][]`, `maxItems?` (8)        | `vec2 u_<clé>[maxItems]` + `int u_<clé>Count` | oui (point par point, si même nombre de points) |
| `asset`    | id d'un asset raster du projet ou `null` | `sampler2D u_<clé>` + `vec2 u_<clé>Size` | non — `import: 'cube'` : bouton qui charge une LUT 3D .cube (rangée N² × N, cf. `document/lut.ts` et l'effet Couleur) |
| `text`     | `string` (`multiline?`)            | — (à utiliser dans `textures`)              | non |
| `json`     | données libres (ex. traits de pinceau) | — (pas de champ d'UI)                   | non |

L'UI génère le panneau automatiquement : curseurs, cases, menus, sélecteur
OKLCh (couleur), éditeur de palette en OKLCh, éditeur de dégradé, points, etc.
Les paramètres `animatable` reçoivent un bouton d'image-clé ◆ (interpolation
linéaire). Le moteur vous donne toujours les valeurs **résolues au temps
courant** : vous n'avez jamais à gérer l'animation.

Unités : exprimez les tailles en **pixels de l'image pleine résolution** et
multipliez par `u_pxScale` dans le shader (aperçu à la résolution de l'écran,
export en pleine résolution : le rendu reste identique).

### Passes GPU

```ts
interface GpuPass {
  id?: string                       // nommer la sortie → 'pass:<id>'
  frag: string                      // GLSL ES 3.00 SANS #version ni precision
  uniforms?: (p, ctx) => Record<string, number | boolean | number[]>
  inputs?: Record<string, PassInputRef>   // samplers supplémentaires (vous les déclarez)
  size?: number | ((p, ctx) => [w, h])    // facteur de la taille d'entrée (défaut 1)
  repeat?: number | ((p, ctx) => number)  // itérations ping-pong (u_iteration)
  format?: 'rgba16f' | 'rgba32f'
  filter?: 'linear' | 'nearest'
  enabled?: (p, ctx) => boolean           // false = passe sautée (aussi sur les passes CPU)
}
```

Le moteur ajoute un **prélude** avant votre code ; vous écrivez directement
`void main() { … outColor = …; }`. Déjà déclarés (ne pas redéclarer) :

```glsl
in vec2 v_uv;               // (0,0) = haut-gauche de l'image, (1,1) = bas-droite
out vec4 outColor;          // RGBA linéaire, alpha non prémultiplié
uniform sampler2D u_input;    // entrée du calque
uniform sampler2D u_previous; // sortie de la passe / itération précédente (= u_input au début)
uniform sampler2D u_source;   // premier calque média placé sur le fond, sans effet
uniform sampler2D u_mask;     // masque du calque (canal r), blanc s'il n'y en a pas
uniform vec2  u_resolution;   // taille de la cible de cette passe (px)
uniform vec2  u_texel;        // 1 / u_resolution
uniform vec2  u_inputSize;    // taille de l'entrée du calque
uniform vec2  u_imageSize;    // taille de l'image pleine résolution (le canevas fixe s'il y en a un, sinon le média)
uniform float u_pxScale;      // u_inputSize.x / u_imageSize.x (≤ 1 en aperçu, 1 à l'export)
uniform float u_time;         // secondes
uniform int   u_frame, u_iteration;
// + les uniforms de vos paramètres (tableau ci-dessus)
// + src/shaderlib : cfx_luma, cfx_linear_to_srgb, cfx_srgb_to_linear,
//   cfx_linear_to_oklab, cfx_oklab_to_linear, cfx_hash(vec2), cfx_pcg(uint)
```

Les erreurs de compilation s'affichent dans le panneau du calque (numéros de
ligne relatifs à votre fichier grâce à `#line 1`).

`PassInputRef` : `'input' | 'previous' | 'source' | 'mask' | 'pass:<id>' |
'texture:<nom>' | 'asset:<paramètre>'`. Pour ces entrées supplémentaires,
déclarez vous-même l'uniform (`uniform sampler2D u_blurH;` ou `uniform highp
sampler3D u_dots;` pour une texture 3D).

`PassContext` (`ctx`) : `width`, `height` (cible), `inputWidth/Height`,
`imageWidth/Height`, `pxScale`, `time`, `frame`, `fps`, `duration` (de la timeline), `iteration`, `exporting`,
`layerId` (pour un état propre au calque côté Rust, ex. suivi en direct de Suivi).

### Textures fournies par l'effet

Pour une LUT, un motif de tramage (texture 3D façon Dither3D), un SDF de glyphe
ou de SVG, un champ de déplacement calculé depuis des traits :

```ts
textures: {
  dots: {
    key: (p, ctx) => `${p.dotsPerSide}`,     // reconstruite quand la clé change
    build: (p, ctx) => ({ width, height, depth, format: 'r8', data, filter: 'linear', wrap: 'repeat' }),
  },
},
passes: [{ frag, inputs: { u_dots: 'texture:dots' } }],
```

`ctx` (`TextureContext`) donne `imageWidth/Height`, `inputWidth/Height`,
`pxScale`, `time`, `frame`, `fps`, `exporting` : mettez dans `key` tout ce que
`build` en lit. `build` peut renvoyer une `Promise` (ex. rastériser une police
avec `OffscreenCanvas`) : en aperçu, la version précédente reste affichée en
attendant (noir la toute première fois) et le calcul n'est jamais relancé
deux fois pour la même clé ; à l'export, le moteur attend. Formats : `r8 rg8 rgba8 r16f rg16f rgba16f r32f
rg32f rgba32f` ; `depth > 0` → texture 3D.

### Passes CPU (Rust)

Pour un algorithme séquentiel (diffusion d'erreur Floyd–Steinberg, Atkinson…)
ou du ML local :

```ts
passes: [
  { frag: prepareFrag },                                   // optionnel
  { kind: 'cpu', op: 'dither.error-diffusion', args: (p, ctx) => ({ kernel: p.kernel, levels: 2 }) },
  { frag: finishFrag },                                    // optionnel, lit u_previous
]
```

Côté Rust, créez `src-tauri/src/cpu/ops/dither_error_diffusion.rs` :

```rust
use crate::cpu::{CpuImage, CpuOp, CpuRegistry};

pub fn register(registry: &mut CpuRegistry) { registry.register(ErrorDiffusion); }

struct ErrorDiffusion;
impl CpuOp for ErrorDiffusion {
    fn id(&self) -> &'static str { "dither.error-diffusion" }  // préfixe = id de l'effet
    fn run(&self, mut img: CpuImage, args: &serde_json::Value) -> Result<CpuImage, String> {
        // img.data : RGBA f32 linéaire, lignes de haut en bas, img.width × img.height
        Ok(img)
    }
}
```

`build.rs` découvre le fichier tout seul. L'entrée est la sortie de la passe
précédente (`input?: PassInputRef` pour changer) lue depuis le GPU ; la sortie
(même taille ou non) est réinjectée en RGBA16F. Le résultat est mis en cache
par contenu + `args`. En aperçu le calcul est asynchrone (le dernier résultat
reste affiché) ; à l'export le moteur attend. L'aperçu étant à la résolution
de l'écran, un algorithme dépendant de l'échelle doit utiliser `ctx.pxScale`
dans `args`. Exemple complet : `src/effects/_cpu-demo/` + `src-tauri/src/cpu/ops/example_threshold.rs`.

## Effet de référence

`src/effects/levels/` : exposition, contraste autour d'un pivot, gamma, points
noir / blanc, filtre couleur, mode luminance seule. Une passe, uniquement des
uniforms automatiques.

## Vérifier

```powershell
npm run lint        # oxlint + frontières d'import
npm run typecheck
npm test
cd src-tauri; cargo test   # si vous avez ajouté une op CPU
npm run tauri dev   # « + Effet » → votre catégorie
```

Testez : empilement avec d'autres calques, modes de fusion, opacité, masque,
animation d'un paramètre (◆), export PNG (pleine résolution identique à
l'aperçu) et MP4.

### Analyse vidéo (`analysis`)

Pour un calcul sur toute la vidéo (ex. points suivis de l'effet Suivi) :

```ts
params: { analysis: { type: 'json', label: 'Analyse', default: null, hidden: true } },
analysis: { kind: 'tracking', param: 'analysis' },
```

Le panneau du calque affiche alors un bouton « Analyser » (progression,
annulation). L'analyse porte sur l'entrée du calque : la vidéo seule (lue par
ffmpeg) s'il n'y a rien de visible en dessous, sinon le projet rendu image par
image jusqu'au calque exclu (photo animée, calques en dessous, canevas ; voir
`analyzeLayer` dans `src/app/actions.ts` et `src/document/analysis.ts`). Le
calcul tourne côté Rust (`src-tauri/src/analysis.rs`, mis en cache dans le
dossier de l'app tant que l'entrée ne change pas) et le résultat
(`AnalysisInfo` : `file`, `fps`, `frames`…) est écrit dans le paramètre. L'effet
le passe à une opération CPU qui lit `file` à l'image courante (voir
`src/effects/tracking/` et `tracking_tracks.rs`). Seul `kind: 'tracking'` existe
pour l'instant : un nouveau type d'analyse s'ajoute dans `analysis.rs`.

## Quand le contrat ne suffit pas

Ne contournez pas les règles (pas d'import du moteur, pas de modification du
cœur). Écrivez le besoin précis (ex. « il me faut la sortie d'un autre calque »)
dans les notes de session ou le message de fin : la session « cœur » étendra
le contrat de façon rétro-compatible.

### Champ police

Un paramètre `text` avec `font: true` s'affiche comme un champ Police avec recherche parmi les
polices installées (`platform.fonts()`, noms de famille CSS). Le shader n'en reçoit rien : lisez-le
dans une texture (`textures`, OffscreenCanvas), comme les effets Texte et Anneaux.
