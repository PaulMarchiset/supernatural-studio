// Pack d'icônes Supernatural Studio : uniquement celles dont l'app a besoin.
// Grille carrée 24×24, angles vifs (aucun arrondi : extrémités carrées,
// jonctions en onglet), trait de 1,5 sur 24 → 1 px à 16 px.

type Shape = { d: string; fill?: boolean }

const ICONS: Record<string, Shape[]> = {
  brush: [{ d: 'M20 4 L11.5 12.5' }, { d: 'M11.5 12.5 L14 15 L9 20 L4 20 L4 15 L9 10 Z' }],
  'chevron-down': [{ d: 'M6 9 L12 15 L18 9' }],
  'chevron-left': [{ d: 'M15 6 L9 12 L15 18' }],
  'chevron-right': [{ d: 'M9 6 L15 12 L9 18' }],
  copy: [{ d: 'M8 8 H20 V20 H8 Z' }, { d: 'M16 8 V4 H4 V16 H8' }],
  crosshair: [{ d: 'M6 6 H18 V18 H6 Z' }, { d: 'M12 2 V8 M12 16 V22 M2 12 H8 M16 12 H22' }],
  diamond: [{ d: 'M12 3 L21 12 L12 21 L3 12 Z' }],
  // Progression : traits de plus en plus serrés.
  gradient: [{ d: 'M3 3 H21 V21 H3 Z' }, { d: 'M9 3 V21 M13.5 3 V21 M16.5 3 V21 M18.75 3 V21' }],
  // Œil : lentille à pans coupés (ne pas confondre avec le losange des images-clés).
  eye: [{ d: 'M2 12 L7 7 H17 L22 12 L17 17 H7 Z' }, { d: 'M10 10 H14 V14 H10 Z' }],
  'eye-off': [{ d: 'M2 12 L7 7 H17 L22 12 L17 17 H7 Z' }, { d: 'M10 10 H14 V14 H10 Z' }, { d: 'M4 3 L20 21' }],
  film: [{ d: 'M4 3 H20 V21 H4 Z' }, { d: 'M8 3 V21 M16 3 V21 M4 8 H8 M4 12 H8 M4 16 H8 M16 8 H20 M16 12 H20 M16 16 H20' }],
  // Ajuster à la fenêtre : quatre coins.
  fit: [{ d: 'M3 8 V3 H8 M16 3 H21 V8 M21 16 V21 H16 M8 21 H3 V16' }],
  folder: [{ d: 'M3 5 H10 L12 8 H21 V19 H3 Z' }],
  // Alerte : losange plein-cadre, point d'exclamation.
  alert: [{ d: 'M12 2 L22 12 L12 22 L2 12 Z' }, { d: 'M12 7 V13 M12 16 V17' }],
  // Préréglage : trois curseurs réglés.
  preset: [{ d: 'M4 6 H20 M4 12 H20 M4 18 H20' }, { d: 'M8 4 V8 M15 10 V14 M10 16 V20' }],
  // Son : croche carrée.
  music: [{ d: 'M9 18 V5 L20 3 V16' }, { d: 'M5 15 H9 V19 H5 Z M16 13 H20 V17 H16 Z' }],
  // Rechercher : loupe carrée.
  search: [{ d: 'M4 4 H15 V15 H4 Z' }, { d: 'M15 15 L21 21' }],
  // Main / déplacement : quatre flèches.
  hand: [{ d: 'M12 3 V21 M3 12 H21' }, { d: 'M9 6 L12 3 L15 6 M9 18 L12 21 L15 18 M6 9 L3 12 L6 15 M18 9 L21 12 L18 15' }],
  image: [{ d: 'M3 4 H21 V20 H3 Z' }, { d: 'M3 17 L9 11 L13 15 L16 12 L21 17' }, { d: 'M15 7 H17 V9 H15 Z' }],
  // Mise à jour : flèche vers le bas posée sur une ligne.
  download: [{ d: 'M12 3 V15' }, { d: 'M7 10 L12 15 L17 10' }, { d: 'M4 20 H20' }],
  // Ajouter un média : image ouverte en haut à droite, plus dans le coin.
  'image-plus': [{ d: 'M14 4 H3 V20 H21 V11' }, { d: 'M3 17 L9 11 L13 15 L16 12 L21 17' }, { d: 'M19 2 V8 M16 5 H22' }],
  // Remplacer : deux cases, flèches croisées.
  swap: [{ d: 'M3 3 H10 V10 H3 Z' }, { d: 'M14 14 H21 V21 H14 Z' }, { d: 'M13 6.5 H17.5 V11 M15.5 9 L17.5 11 L19.5 9' }, { d: 'M11 17.5 H6.5 V13 M4.5 15 L6.5 13 L8.5 15' }],
  // Calque d'effet : feuilles empilées.
  layers: [{ d: 'M12 3 L21 8 L12 13 L3 8 Z' }, { d: 'M3 12 L12 17 L21 12' }, { d: 'M3 16 L12 21 L21 16' }],
  lasso: [{ d: 'M5 9 L12 4 L20 8 L18 14 L9 15 Z' }, { d: 'M9 15 L8 19 L11 21' }],
  minus: [{ d: 'M5 12 H19' }],
  'move-vertical': [{ d: 'M12 3 V21' }, { d: 'M8 7 L12 3 L16 7 M8 17 L12 21 L16 17' }],
  pause: [{ d: 'M7 5 H10 V19 H7 Z M14 5 H17 V19 H14 Z', fill: true }],
  play: [{ d: 'M7 4 L20 12 L7 20 Z', fill: true }],
  // Placer le média : cadre et ses quatre poignées.
  place: [{ d: 'M7 5 H17 M19 7 V17 M17 19 H7 M5 17 V7' }, { d: 'M3 3 H7 V7 H3 Z M17 3 H21 V7 H17 Z M17 17 H21 V21 H17 Z M3 17 H7 V21 H3 Z' }],
  plus: [{ d: 'M12 5 V19 M5 12 H19' }],
  repeat: [{ d: 'M4 11 V7 H18' }, { d: 'M15 4 L18 7 L15 10' }, { d: 'M20 13 V17 H6' }, { d: 'M9 14 L6 17 L9 20' }],
  'skip-back': [{ d: 'M6 5 V19' }, { d: 'M19 5 L9 12 L19 19 Z', fill: true }],
  square: [{ d: 'M5 5 H19 V19 H5 Z' }],
  'square-dashed': [
    { d: 'M4 4 H8 M11 4 H13 M16 4 H20 V8 M20 11 V13 M20 16 V20 H16 M13 20 H11 M8 20 H4 V16 M4 13 V11 M4 8 V4' },
  ],
  trash: [{ d: 'M4 6 H20 M9 6 V3 H15 V6' }, { d: 'M6 6 L7 21 H17 L18 6' }, { d: 'M10 10 V17 M14 10 V17' }],
  waves: [{ d: 'M2 9 L6 6 L10 9 L14 6 L18 9 L22 6' }, { d: 'M2 17 L6 14 L10 17 L14 14 L18 17 L22 14' }],
  x: [{ d: 'M5 5 L19 19 M19 5 L5 19' }],
}

/** Icône par nom ; un nom inconnu (glyphe d'un outil tiers) est affiché tel quel. */
export function Icon({ name, size = 16, className }: { name: string; size?: number; className?: string }) {
  const shapes = ICONS[name]
  if (!shapes) return <span className={`glyph ${className ?? ''}`}>{name}</span>
  return (
    <svg
      className={`ico ${className ?? ''}`}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="square"
      strokeLinejoin="miter"
      aria-hidden
    >
      {shapes.map((s, i) => (
        <path key={i} d={s.d} fill={s.fill ? 'currentColor' : 'none'} stroke={s.fill ? 'none' : 'currentColor'} />
      ))}
    </svg>
  )
}
