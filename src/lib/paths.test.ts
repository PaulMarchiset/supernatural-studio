import { describe, expect, it } from 'vitest'

import { dirOf, fileNameOf, isAbsolutePath, joinPath, relativePath } from './paths'

describe('chemins', () => {
  it('absolu, nom, dossier', () => {
    expect(isAbsolutePath('C:\\a\\b.jpg')).toBe(true)
    expect(isAbsolutePath('/Users/a/b.jpg')).toBe(true)
    expect(isAbsolutePath('\\\\nas\\photos\\a.jpg')).toBe(true)
    expect(isAbsolutePath('media/a.jpg')).toBe(false)
    expect(fileNameOf('C:\\a\\b.jpg')).toBe('b.jpg')
    expect(dirOf('C:\\a\\b.jpg')).toBe('C:\\a')
    expect(dirOf('/a/b.jpg')).toBe('/a')
    expect(dirOf('/b.jpg')).toBe('/')
  })

  it('joindre, avec « .. » et le séparateur du dossier', () => {
    expect(joinPath('C:\\Projets\\Affiche', 'media/a.jpg')).toBe('C:\\Projets\\Affiche\\media\\a.jpg')
    expect(joinPath('C:\\Projets\\Affiche', '../Photos/a.jpg')).toBe('C:\\Projets\\Photos\\a.jpg')
    expect(joinPath('/Users/p/Projet/', 'media/a.jpg')).toBe('/Users/p/Projet/media/a.jpg')
  })

  it('relatif au dossier du projet', () => {
    expect(relativePath('C:\\Projets\\Affiche', 'C:\\Projets\\Affiche\\media\\a.jpg')).toBe('media/a.jpg')
    expect(relativePath('C:\\Projets\\Affiche', 'c:\\projets\\Photos\\a.jpg')).toBe('../Photos/a.jpg')
    expect(relativePath('C:\\Projets', 'D:\\Photos\\a.jpg')).toBeNull()
    expect(relativePath('/Users/p/Projet', '/Users/p/Photos/a.jpg')).toBe('../Photos/a.jpg')
    expect(relativePath('/Users/p', 'C:\\a.jpg')).toBeNull()
    // Aller-retour.
    expect(joinPath('C:\\X\\Y', relativePath('C:\\X\\Y', 'C:\\X\\Z\\a.jpg')!)).toBe('C:\\X\\Z\\a.jpg')
  })
})
