// Événements DOM internes à l'interface.

/** Ouvre le choix d'effet (menu Calque, raccourci Maj+A). */
export const OPEN_EFFECT_PICKER = 'ss:open-effect-picker'

const TEXT_INPUTS = new Set(['text', 'number', 'search', 'email', 'password', 'url', 'tel'])

/**
 * Le focus est-il dans un champ où l'on tape du texte ? Les curseurs (range),
 * cases à cocher et boutons n'en sont pas : les raccourcis (Espace, flèches,
 * outils) doivent continuer de marcher après un clic dessus.
 */
export function isTextEntry(el: Element | null = document.activeElement): boolean {
  if (el instanceof HTMLInputElement) return TEXT_INPUTS.has(el.type)
  return el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement || (el instanceof HTMLElement && el.isContentEditable)
}
