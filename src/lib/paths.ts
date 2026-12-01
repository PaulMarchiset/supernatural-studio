// Chemins de fichiers Windows (C:\…, \\serveur\…) et Unix (/…), sans Node. Pur.

/** Séparateur du chemin (\ s'il en contient un, sinon /). */
export function sepOf(p: string): '\\' | '/' {
  return p.includes('\\') ? '\\' : '/'
}

export function isAbsolutePath(p: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(p) || p.startsWith('/') || p.startsWith('\\\\')
}

/** Nom du fichier (dernier élément). */
export function fileNameOf(p: string): string {
  return p.split(/[\\/]/).pop() ?? p
}

/** Dossier du fichier (sans séparateur final). */
export function dirOf(p: string): string {
  const i = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'))
  return i <= 0 ? p.slice(0, i + 1) : p.slice(0, i)
}

/** Joint un dossier et un chemin relatif (« / » ou « \ »), avec le séparateur du dossier. */
export function joinPath(dir: string, rel: string): string {
  const sep = sepOf(dir)
  const parts = dir.split(/[\\/]/)
  if (parts[parts.length - 1] === '') parts.pop()
  for (const part of rel.split(/[\\/]/)) {
    if (!part || part === '.') continue
    if (part === '..') {
      if (parts.length > 1) parts.pop()
    } else parts.push(part)
  }
  return parts.join(sep)
}

const segments = (p: string) => p.split(/[\\/]/).filter((s) => s !== '')
const windowsy = (p: string) => /^[A-Za-z]:/.test(p) || p.startsWith('\\\\')

/**
 * Chemin de `target` relatif au dossier `dir`, avec des « / » ; null si
 * impossible (lecteurs différents, chemin non absolu).
 */
export function relativePath(dir: string, target: string): string | null {
  if (!isAbsolutePath(dir) || !isAbsolutePath(target)) return null
  const win = windowsy(dir)
  if (win !== windowsy(target)) return null
  const eq = (a: string, b: string) => (win ? a.toLowerCase() === b.toLowerCase() : a === b)
  const a = segments(dir)
  const b = segments(target)
  if (!a.length || !b.length || !eq(a[0], b[0])) return null
  let i = 0
  while (i < a.length && i < b.length && eq(a[i], b[i])) i++
  return [...Array<string>(a.length - i).fill('..'), ...b.slice(i)].join('/')
}
