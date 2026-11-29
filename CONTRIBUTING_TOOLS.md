# Écrire un outil de canevas

Un outil (sélection rectangle / lasso / pinceau, pinceau de fluidité,
poignées des centres de rotation…) transforme des gestes sur le viewer en
modifications **du document**. Il ne dessine jamais dans WebGL ni dans React :
il écrit des données, le moteur et l'UI suivent.

## Ce que vous créez

```
src/tools/<id>/index.ts   ← export default defineTool({...})
src/tools/<id>/*.ts       ← votre code
```

Découverte automatique, aucun fichier existant à modifier. Le bouton apparaît
dans la barre d'outils (ordre `order`), avec son raccourci.

## Règles d'import (vérifiées par `npm run lint`)

Un outil peut importer : `../contract` (`src/tools/contract.ts`),
`../../document/*` (types, opérations pures, animation), `../../lib/*`,
`../_kit/*` (code partagé entre outils, ignoré par le registre) et ses propres
fichiers. Jamais : un autre outil, `engine/`, `ui/`, `effects/`,
`platform/`, React. Si vous avez besoin du schéma d'un effet, lisez les
paramètres du calque (`layer.params`) et utilisez les opérations du document.

## Le contrat

```ts
import { defineTool } from '../contract'

export default defineTool({
  id: 'select-rect',        // = nom du dossier
  name: 'Sélection rectangle',
  icon: 'square-dashed',     // icône du pack de l'app (src/ui/icons.tsx) ; ajoutez-y la vôtre au besoin (24×24, angles vifs)
  shortcut: 'm',             // optionnel
  cursor: 'crosshair',
  order: 10,
  options: { /* schéma de paramètres → barre d'options générée */ },
  appliesTo: (layer, project) => true,   // optionnel : outil masqué sinon (ex. fluidité, placement sur canevas)
  create(ctx) {
    return {
      onPointerDown(e) {}, onPointerMove(e) {}, onPointerUp(e) {},
      onPointerLeave() {},                // le pointeur sort du viewer
      onPointerCancel() {},               // geste interrompu par le système
      onWheel(e) { return false },        // true = molette consommée (sinon zoom)
      onKeyDown(e) { return false },      // true = touche consommée : les raccourcis
      onKeyUp(e) { return false },        //   globaux (Suppr, Espace…) l'ignorent alors
      drawOverlay(g) {},                  // Canvas2D en pixels CSS
      dispose() {},
    }
  },
})
```

### Événements (`ToolPointerEvent`)

- `screen: [x, y]` — pixels CSS dans le viewer ;
- `image: [x, y]` — pixels de l'image **pleine résolution** ;
- `uv: [u, v]` — coordonnées normalisées 0..1, (0,0) = haut-gauche : c'est
  l'espace des paramètres `point` / `points` et des masques vectoriels ;
- `button`, `buttons`, `pressure`, `pointerType`, `shiftKey`, `altKey`,
  `ctrlKey`, `metaKey` ; `ToolWheelEvent` ajoute `deltaX`, `deltaY`.

Le viewer capture le pointeur pendant un geste. Clic molette ou Espace maintenu
= pan/zoom temporaire (vous ne recevez rien), la molette zoome si vous ne la
consommez pas.

### Contexte (`ToolContext`)

| membre | rôle |
|---|---|
| `document.get()` | projet courant (immuable) |
| `document.apply(label, p => op(p, …), { coalesce? })` | modification annulable ; `coalesce` fusionne les modifications successives |
| `document.begin(label)` / `commit()` / `cancel()` | un geste (trait de pinceau) = une seule annulation ; `cancel` restaure |
| `session.get()` / `setView({...})` / `setActiveLayer(id)` | état hors historique (vue, temps, calque actif, options) |
| `view()` | `ViewTransform` : `zoom`, `imageToScreen`, `screenToImage`, `imageRect()` |
| `viewportSize()` / `imageSize()` | tailles du viewer (CSS) et de l'image pleine résolution : le canevas fixe (`project.canvas`) s'il y en a un, sinon le média |
| `mediaSize(layerId?)` | taille pleine résolution du calque média `layerId` (sans argument : le premier, = `imageSize()` sans canevas fixe) |
| `activeLayer()` | calque actif ou `null` |
| `options()` / `setOption(clé, valeur)` | lire / modifier les options de l'outil (la barre d'options suit) |
| `requestOverlay()` | redessine la surcouche (le viewer la redessine aussi à chaque changement du document ou de la vue) |
| `setCursor(css)` | curseur du viewer |

### Où écrire ?

Toujours via les opérations pures de `src/document/ops.ts` (ou vos propres
fonctions pures sur `Project`) :

- **masques** : `upsertMask(p, { id, name, kind: 'vector', shapes, feather })`
  puis `setLayerProps(p, layerId, { maskId })` ; masques peints :
  `upsertAsset(p, rasterAsset)` + masque `{ kind: 'raster', assetId }` ;
- **paramètres d'effet** (centres de rotation, traits de fluidité stockés en
  `json`) : `setParam(p, layerId, key, value, time)` — si le paramètre est
  animé, l'image-clé au temps courant est mise à jour automatiquement ;
- **rasters** (déplacement de fluidité) : `upsertAsset` avec un **nouvel
  objet** à chaque modification (les assets sont immuables, le moteur met en
  cache par identité). Pendant un geste, mettez à jour l'asset à fréquence
  raisonnable et faites `begin` / `commit` pour une seule annulation.

Le temps courant : `ctx.session.get().time` (alignez sur la trame avec
`Math.round(t * fps) / fps`, `fps = ctx.document.get().timeline.fps`).

## Outil de référence

`src/tools/pan-zoom/` : glisser = déplacer, molette = zoom centré sur le
curseur, double-clic = ajuster, Ctrl+0 / Ctrl+1, option « zoom au clic ».
Il n'écrit que la vue (session).

## Vérifier

```powershell
npm run lint
npm run typecheck
npm run tauri dev
```

Testez annuler / rétablir (Ctrl+Z / Ctrl+Maj+Z) après un geste, le zoom
(coordonnées `image` / `uv` justes à tous les niveaux), et l'enregistrement /
rechargement du projet.
