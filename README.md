# Supernatural Studio

Outil d'effets créatifs pour photos (JPEG, PNG, TIFF, RAW Sony `.arw`, `.dng`…)
et vidéos, en application de bureau **Tauri 2** (backend Rust, WebView2) avec
un front **Vite + React + TypeScript** et un moteur de rendu **WebGL2 brut**.
Tout est calculé **en lumière linéaire** (RGBA16F), avec une pile de calques à
la Photoshop : modes de fusion, opacité, masques, groupes, animation par
images-clés, export PNG 16 bits, TIFF 16 ou 32 bits flottant et vidéo MP4 / ProRes.

Le cœur ne contient qu'**un effet de référence** (`levels`) et **un outil de
référence** (`pan-zoom`). Les effets et outils suivants s'ajoutent chacun dans
leur dossier, sans toucher au cœur : voir
[CONTRIBUTING_EFFECTS.md](CONTRIBUTING_EFFECTS.md) et
[CONTRIBUTING_TOOLS.md](CONTRIBUTING_TOOLS.md).

## Lancer

Prérequis : Node 20+, Rust stable (MSVC), WebView2 (fourni avec Windows 11),
**ffmpeg + ffprobe** dans le `PATH` (`winget install Gyan.FFmpeg`) ou dans
`src-tauri/binaries/` (voir [src-tauri/binaries/README.md](src-tauri/binaries/README.md)).

```powershell
npm install
```

```powershell
npm run tauri dev
```

La première compilation Rust prend plusieurs minutes (les dépendances sont
compilées optimisées même en dev : le dématriçage RAW serait sinon très lent).

Autres commandes :

```powershell
npm run lint        # oxlint + vérification des frontières entre modules
npm run typecheck   # tsc
npm test            # tests unitaires (document, couleur, trames)
cd src-tauri; cargo test
npm run tauri build # installeur NSIS
```

## Utilisation

Disposition : **01 Pile** à gauche (médias et effets empilés, le bas de la
liste est le bas de la pile), l'image au centre (outils dans la bande du
haut), **02 Réglages** à droite : les réglages du calque cliqué dans la pile
(clic dans le vide de la pile : le canevas).

1. **Ouvrir** (Ctrl+O, ou glisser un fichier sur la fenêtre) : un média ou un projet `.pmx`, dans la même fenêtre de choix. Un RAW affiche d'abord
   son JPEG embarqué, puis l'image développée en linéaire.
2. Le fichier devient le premier **calque média** de la pile. Clic dessus :
   exposition (IL), température et teinte — appliquées au développement côté
   Rust (le dématriçage n'est fait qu'une fois).
3. **+ Effet** → *Niveaux*. Dans les réglages : paramètres, mode de
   **fusion**, **opacité**, **progression** (dégradé linéaire ou radial : l'effet passe
   de plein à nul ; outil **G** pour le placer, inverser, ◆ pour l'animer) et **masque**
   (▭ / ◯, contour, inverser).
4. **◆** à côté d'un paramètre animable : crée une image-clé au temps courant.
   La timeline montre les images-clés du calque actif : clic = y aller (l'inspecteur
   montre et modifie leurs valeurs), glisser = les déplacer, double-clic = **courbe** vers
   l'image-clé suivante (préréglages Douce, Entrée, Sortie, Forte, Élan, Maintien, ou Bézier
   libre à deux poignées), clic droit = supprimer ;
   le bouton ◆ du transport déplie une piste par paramètre. Espace = lecture.
5. **Enregistrer** : projet `.pmx` (du JSON lisible ; les anciens `.cfx.json` s'ouvrent encore). **Exporter…** : PNG ou
   TIFF 16 bits sRGB ou 32 bits flottant linéaire (trame courante, pleine résolution,
   dpi d'impression et profil ICC inscrits), MP4 H.264 (Instagram) ou
   ProRes 422 HQ (DaVinci), audio de la vidéo principale recopié.

### Médias déplacés et paquets .pmp

Le .pmx ne contient pas les médias, seulement leurs chemins (comme Premiere ou DaVinci). Il garde
aussi leur chemin relatif au .pmx : à l'ouverture, un média introuvable est cherché là, puis par
son nom dans le dossier du projet et ses sous-dossiers. Ceux qui manquent encore sont listés
(fenêtre « Médias introuvables », loupe = chercher le fichier ; les autres du même dossier
suivent). Fichier → Exporter le paquet (.pmp)… met le projet et tous ses médias dans un seul
fichier (zip sans compression, chemins relatifs `media/…`) ; l'ouvrir le décompresse dans un
dossier à côté. Les analyses vidéo (Suivi) ne sont pas dans le paquet : à relancer.

### Son

Le son de la vidéo principale et des pistes son ajoutées (Calque → Ajouter un son…, bouton ♪ de
la timeline, ou glisser un fichier audio) : une piste par son sous la timeline, avec sa forme
d'onde. Glisser un bloc le déplace, glisser un bord le coupe ; le panneau de droite règle volume
(dB), fondus, muet, début, découpe et longueur. L'aperçu les joue (Web Audio, décodés une fois par
ffmpeg), l'export les mixe (ffmpeg : volume, fondus, décalage, amix). Les pistes son suivent les
médias dans les paquets .pmp et la recherche des fichiers déplacés.

### Groupes isolés

Un groupe est isolé par défaut (réglage « Isoler » du groupe) : son contenu est rendu sur fond
transparent, ses effets ne touchent que lui, puis il est posé sur ce qui est en dessous (ex. un
texte et ses effets dans un groupe). Non isolé (régions, anciens projets), ses effets voient tout
ce qui est en dessous.

### Texte et préréglages

Effet Texte (catégorie Typographie) : texte multiligne, police installée (champ Police avec
recherche, chaque nom dans sa police ; noms lus dans les fichiers de polices du système), graisse,
italique, taille (% de la hauteur), couleur, position, rotation, alignement, interligne,
espacement, ombre. Préréglages : bouton ☰ de l'en-tête d'un effet (enregistrer les réglages actuels
sous un nom, appliquer, supprimer) ; ils apparaissent aussi dans « + » (recherche et sous chaque
effet). Enregistrés dans les données de l'app (settings/presets.json).

### Timeline

Bord du haut des pistes dépliées (◆) : glisser pour changer leur hauteur. Glisser dans le vide des
pistes : sélection au lasso (Maj : ajouter). Sans calque sélectionné : la barre de temps montre les
images-clés de tous les calques, et ◆ déplie une piste par calque animé.

### Caméra

L'effet Caméra (catégorie Mouvement) déplace, agrandit et tourne tout ce qui est en dessous ;
Position X / Y et Zoom s'animent (◆). Bords « Étirer » prolonge l'image par sa dernière rangée
de pixels : posée au-dessus d'un Étirement, la caméra file dans les traînées au-delà du bord.

### Fenêtres, clic droit, aide, journal

Les questions (fermer sans enregistrer, quitter, ajouter un média…) s'affichent dans l'app, pas dans
une boîte du système ; les fenêtres se ferment avec la croix en haut à droite (ou Échap). Le menu du
clic droit du navigateur est désactivé ; les champs de texte ont le leur (couper, copier, coller).
Aide → Raccourcis (F1) liste tous les raccourcis et gestes. Aide → Journal (bêta) montre le fichier
journal (`supernatural-studio.log`, 2 Mo, un ancien gardé) à joindre en cas de souci : il contient des
chemins de fichiers. En dev, tous les shaders d'effets sont compilés au lancement (au repos) : une
erreur s'affiche en bas et dans le journal.

### Fermeture et récupération

Quitter (croix, Alt+F4, ⌘Q) avec des projets non enregistrés propose Enregistrer / Quitter sans
enregistrer / Annuler. Toutes les 15 s, une copie de secours de chaque projet modifié est écrite
dans le dossier de données de l'app (`recovery/`) ; elle disparaît à l'enregistrement, à la
fermeture de l'onglet ou en quittant. Après un plantage ou une coupure, le lancement suivant
propose de les récupérer (projets rouverts non enregistrés, rattachés à leur .pmx).

### Plusieurs médias (calques média)

Chaque photo, RAW ou vidéo est un calque de la pile, avec position, échelle,
rotation, opacité, mode de fusion, masque et progression. Un effet ne
s'applique qu'à ce qui est **en dessous** de lui. Exemple, de bas en haut :
photo A, *Fluidité* (sur A seule), vidéo B posée par-dessus, *Grain* (sur
tout) ; sous la pile, le fond du canevas.

- **Ajouter un média** (icône image + dans la pile, Calque → Ajouter un
  média…, Ctrl+Maj+M) : nouveau calque au-dessus du calque actif (dans le
  groupe sélectionné).
- **Glisser un fichier** sur un projet ouvert : « Ajouter » en fait un calque,
  « Nouvel onglet » l'ouvre à part.
- **Remplacer le média** (icône ⇄ dans l'en-tête des réglages du calque, clic
  droit, ou Fichier → Remplacer le média…) : autre fichier sur le même calque,
  placement remis au centre.
- Sans canevas fixe, le projet prend la taille du **premier** calque média
  (le plus bas) ; celui-ci reste en place, les autres se placent dessus.
- **Vidéo principale** = la vidéo la plus basse de la pile : sa cadence et sa
  durée règlent la timeline (à l'ajout de la première vidéo), son son part à
  l'export. Les autres vidéos ont leur propre **Début** et tiennent leur
  dernière image après la fin de leur fichier. La longueur de l'export est
  celle de la timeline.

### Projets à taille fixe (réseaux sociaux)

Deux façons de travailler :

- **Ouvrir un média** : le canevas prend la taille du média (comme avant).
- **Nouveau projet** (Ctrl+N, ou **Créer** sur l'accueil) : une fenêtre en paysage — aperçu du canevas à gauche (forme, fond, média d'exemple rempli ou ajusté), choix numérotés à droite (01 Format, 02 Durée, 03 Remplissage) — pour un canevas de
  taille fixe, puis **Placer** un premier média (image, RAW ou vidéo), puis
  d'autres avec **Ajouter un média**.
  Préréglages : Carré 1080×1080, Portrait 4:5 1080×1350, Story / Reel / TikTok
  1080×1920, Paysage / YouTube 1920×1080, Libre (px, ou cm + dpi pour l'impression).
  **Durée** : « Média » (celle de la vidéo placée) ou « Fixe » (en secondes) :
  une vidéo plus longue est alors coupée, une plus courte garde sa fin.

Réglages d'un calque vidéo → **Découpe** : **Début** choisit l'instant du
fichier qui tombe au temps 0, **Durée** (vidéo principale) la longueur gardée
(aussi dans la timeline, au plus ce qui reste après le début). Sans durée fixe, bouger le début garde la fin
en place ; avec une durée fixe, le passage glisse sans changer de durée.
L'aperçu, la lecture, l'export, le son et l'analyse suivent ce passage.

Un média arrive en **Remplir** (couvre tout, rogné ; par défaut) ou en
**Ajuster** (entier, couleur de fond autour). Position, échelle et rotation :
outil **Placer le média** (V) — glisser = déplacer (Maj : un axe), coins =
échelle, poignée du haut = rotation (Maj : pas de 15°), flèches = 1 px (Maj : 10) —
ou section **Placement** des réglages du calque (◆ pour les animer). L'outil
agit sur le calque média actif (ou le seul du projet). Les effets s'appliquent à
tout le canevas ; l'aperçu est réduit (2560 px max), l'export sort exactement à la
taille du canevas (le dpi saisi en cm est proposé à l'export).

**Édition → Recadrer au format…** convertit un projet ouvert depuis un média en
projet à canevas ; sur un canevas, **Format du canevas…** change la taille (la
vignette « Média » revient à la taille du premier média ; Remplir / Ajuster
choisi là s'applique aux calques média). Les masques et points
d'effets sont en coordonnées normalisées : après une conversion, ils se
rapportent au canevas.

Raccourcis : Ctrl+N nouveau projet, Ctrl+O ouvrir (média ou projet), Ctrl+Maj+M ajouter un média, V placer le média, F9 courbe Douce sur les images-clés sélectionnées (Maj / Ctrl + clic pour en sélectionner plusieurs), + / − zoom de la timeline autour de la tête de lecture (molette sur la barre de temps : zoom autour du pointeur, Maj + molette : défiler, double-clic sur le bandeau : toute la durée), Ctrl+Maj+O ouvrir un projet, Ctrl+S
enregistrer, Ctrl+Z / Ctrl+Maj+Z annuler / rétablir, Espace lecture, ← / →
trame par trame (Maj = 10), H main, molette = zoom, double-clic = ajuster,
Ctrl+0 ajuster, Ctrl+1 100 %, clic molette ou Espace maintenu = déplacer.

Performances (iGPU Intel UHD) : l'aperçu est rendu à la résolution de l'écran
(2560 px max sur le côté long) ; la pleine résolution n'est rendue qu'à
l'export, par bandes.

## Publication (bêta)

1. Monter le numéro de version dans `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml` et `package.json`.
2. Pousser un tag du même numéro : `git tag v0.9.0` puis `git push origin v0.9.0`.
3. GitHub Actions (`.github/workflows/release.yml`) construit Windows (.exe NSIS) et macOS
   (.dmg universel), ffmpeg embarqué, et crée une release **brouillon**.
4. La publier **sans** cocher « Set as a pre-release » : `/releases/latest` ignore les
   pré-versions, et c'est là que l'app cherche. Les apps installées la proposent au lancement
   (carré « ↓ version » dans la barre de titre ; plugin updater, `latest.json`).

Secrets du dépôt : `TAURI_SIGNING_PRIVATE_KEY` (contenu de `~/.tauri/supernatural-studio.key`,
à ne jamais versionner ni perdre : sans elle, plus de mise à jour possible) et
`TAURI_SIGNING_PRIVATE_KEY_PASSWORD` (vide). Pas encore de signature de code : Windows
affiche « Windows a protégé votre ordinateur », macOS demande « Ouvrir quand même » dans
Réglages système → Confidentialité et sécurité (l'app est signée ad hoc).

Installer sur Mac : ouvrir le .dmg, glisser l'app dans Applications, puis lever la
quarantaine une seule fois (équivaut à « Ouvrir quand même ») :

```sh
xattr -dr com.apple.quarantine "/Applications/Supernatural Studio.app"
```

Les mises à jour suivantes, téléchargées par l'app elle-même, ne sont pas mises en quarantaine.
Construire depuis les sources sur le Mac (`npm ci`, `npm run ffmpeg`,
`npm run tauri build -- --config src-tauri/tauri.release.conf.json`) marche aussi, mais
demande Xcode CLT, Rust et Node, pour le même résultat.

Métadonnées d'export : « Supernatural Studio <version> » (Software du PNG / TIFF, encoder de la
vidéo) et « Made with Supernatural Studio » (Comment du PNG, comment de la vidéo). Le champ
« Crédits » de la fenêtre Exporter (mémorisé) va dans Author / Artist et Copyright. « Sur l'image » l'incruste
aussi en blanc discret en bas (à gauche, au centre ou à droite), sur l'image et sur chaque trame vidéo. L'éditeur et
le copyright de l'exe / de l'app Mac sont au nom de Paul Marchiset.

GPU : sous Windows, la WebView est lancée avec `--force_high_performance_gpu` (portables à deux
GPU) ; le GPU réellement utilisé est écrit dans le journal (« GPU : … »).

Ouvrir avec : double-clic sur un `.pmx` (icône propre), « Ouvrir avec » sur les images,
RAW et vidéos (sans devenir l'app par défaut). Si l'app tourne déjà, le fichier s'ouvre
dans un nouvel onglet (instance unique).

## Architecture

Une responsabilité par dossier. Les règles d'import sont vérifiées par
[scripts/check-boundaries.mjs](scripts/check-boundaries.mjs) (`npm run lint`).

```
src-tauri/src/
  io/decode.rs     JPEG/PNG/TIFF (crate image) et RAW (rawler/dnglab) → RGBA f16 linéaire,
                   aperçu JPEG embarqué, développement (balance, exposition) sur cache caméra
  io/video.rs      import vidéo : ffprobe + sessions ffmpeg qui diffusent des trames RGBA8
  io/export.rs     PNG 16 / TIFF 16 et 32f (dpi, ICC sRGB) ; encodeur ffmpeg (H.264 MP4, ProRes 422 HQ MOV)
  io/frame.rs      format binaire « CFX1 » des trames (en-tête JSON + pixels)
  io/ffmpeg.rs     localisation de ffmpeg / ffprobe
  cpu/             registre d'opérations CPU (ops/*.rs auto-enregistrés par build.rs)
  commands.rs      couche de commandes Tauri, fine
  state.rs         caches et sessions

src/
  app/          composition : crée tout, câble, actions (ouvrir, enregistrer, exporter), lecture
  platform/     interface Platform + implémentation Tauri (seul endroit qui importe @tauri-apps/*)
  document/     modèle du projet (JSON), opérations pures, animation, historique, session
  engine/       moteur WebGL2 : graphe de rendu, pool de textures, passes, fusion, masques,
                passes CPU, affichage, lecture pour l'export ; façade sans GL : engine/api.ts
  media/        trames de chaque calque média (photo décodée une fois, une session vidéo par calque,
                lecteurs pleine résolution qui lisent toutes les vidéos en phase) ; timing.ts : temps → trame
  effects/      contract.ts (le contrat), registry.ts (découverte), <id>/ un dossier par effet
  tools/        contract.ts, registry.ts, <id>/ un dossier par outil
  ui/           React : panneaux générés depuis les schémas, calques, viewer, timeline, export
  lib/          utilitaires purs (couleur OKLab, trames/float16, vue)
  shaderlib/    GLSL commun injecté dans chaque passe (luma, OKLab, hash)
```

Qui peut importer quoi :

| module | peut importer |
|---|---|
| `lib/` | `lib/` |
| `document/` | `lib/`, `platform/types.ts` (types) |
| `platform/` | `lib/`, `@tauri-apps/*` |
| `effects/<id>/` | `effects/contract.ts`, `lib/`, `shaderlib/`, son dossier |
| `tools/<id>/` | `tools/contract.ts`, `document/`, `lib/`, son dossier |
| `engine/` | `document/`, `effects/contract.ts` + `registry.ts`, `lib/`, `shaderlib/` |
| `media/` | `document/`, `lib/`, `platform/types.ts` |
| `ui/` | `document/`, registres et contrats, `engine/api.ts` (types), `platform/types.ts`, React |
| `app/` | tout |

Flux d'une trame : `document` (projet) → `media` (une trame par calque média, à
la taille d'aperçu) → `engine` (fond du canevas, transparent sans canevas → calque 0 →
calque 1 → … ; calque média : sa trame placée sur le canevas — remplir / ajuster,
position, échelle, rotation, filtre boîte quand elle est réduite — transparente
autour ; calque d'effet : passes en ping-pong RGBA16F sur le résultat d'en dessous ;
puis composition W3C mode / opacité / masque / progression ; groupes récursifs ;
le calque du bas composé tel quel est placé directement sur le fond, en une passe ;
`source` des effets = premier média placé sur le fond) → affichage linéaire → sRGB avec la vue. À l'export : même
graphe en pleine résolution, encodage sRGB par bandes de 256 lignes, envoi à
Rust (binaire brut).

### Modèle du projet (`document/types.ts`)

```ts
Project = {
  name,
  canvas: null                // taille du premier calque média
        | { width, height, background, preset, dpi?, fit: 'fill' | 'fit' },  // fit : des médias ajoutés
  layers: Layer[],            // index 0 = bas de la pile
  masks: Record<id, Mask>,    // vectoriel (rect / ellipse / polygone, contour) ou raster (asset)
  assets: Record<id, RasterAsset>,  // masques peints, champs de déplacement (base64)
  timeline: { duration, fps },
}
Layer = EffectLayer { effectId, params } | GroupLayer { children, collapsed }
      | MediaLayer { media, placement: { fit, x, y, scale, rotation } }  // x, y en px canevas ; animables
      + { id, name, visible, opacity (animable), blend, maskId, maskInvert, fade? }
MediaSource = { image, path, raw, develop: { exposure, temperature, tint } } | { video, path, info, start? }
ParamSlot = valeur | { keyframes: [{ t, v }] }   // interpolation linéaire
```

Fichier `.pmx` v3 (calques média). Les v1 / v2 (une seule `source`) s'ouvrent :
la source devient le calque média du bas, avec l'ancien `canvas.placement` ;
les v1 n'ont pas de canevas (`canvas: null`). Les clés d'analyse d'un projet à une
seule source restent celles d'avant (pas de nouvelle analyse à faire).
Géométrie du canevas et placement : `document/canvas.ts` ; calques média, vidéo
principale, découpe, timeline : `document/media.ts` (testés dans `canvas.test.ts`,
`timeline.test.ts`, `analysis.test.ts`).

Modes de fusion : normal, obscurcir, produit, densité couleur +, éclaircir,
superposition (écran), densité couleur −, incrustation, lumière tamisée,
lumière crue, différence, exclusion, teinte, saturation, couleur, luminosité.

## Contrats

- Effets : [CONTRIBUTING_EFFECTS.md](CONTRIBUTING_EFFECTS.md) — `src/effects/contract.ts`
- Outils : [CONTRIBUTING_TOOLS.md](CONTRIBUTING_TOOLS.md) — `src/tools/contract.ts`

## Limites connues

- Profils ICC ignorés à l'ouverture : JPEG/PNG/TIFF supposés sRGB (les exports embarquent un profil sRGB) ; vidéos décodées en 8 bits sRGB.
- Capteurs RAW 4 couleurs non pris en charge (Bayer RGB et X-Trans oui).
- L'aperçu reste à la résolution de l'écran même en zoomant à 100 % et plus.
- Version web (portfolio) : il suffira d'ajouter une implémentation de `Platform`.
