// Affichage des raccourcis : écrits « Ctrl+Maj+O » dans le code, montrés
// « ⌘⇧O » sur macOS (où les gestionnaires acceptent déjà Cmd : ctrlKey || metaKey).

const MAC: [RegExp, string][] = [
  [/Ctrl\+/g, '⌘'],
  [/Maj\+/g, '⇧'],
  [/Alt\+/g, '⌥'],
]

export function formatShortcut(s: string, os: 'windows' | 'macos' | 'linux'): string {
  if (os !== 'macos') return s
  if (s === 'Alt+F4') return '⌘Q'
  return MAC.reduce((acc, [re, to]) => acc.replace(re, to), s)
}
