// Champ « Police » : le nom de la famille, avec une recherche parmi les
// polices installées (chaque nom écrit dans sa police). ↑ ↓ Entrée, Échap.
// Un nom qui n'est pas dans la liste reste possible (police web, saisie libre).

import { useEffect, useMemo, useRef, useState } from 'react'

import { useServices } from '../services'

const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()

/** Liste chargée une fois par session (le système ne change pas en cours de route). */
let cached: Promise<string[]> | null = null

const MAX_SHOWN = 80

export function FontField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { platform } = useServices()
  const [fonts, setFonts] = useState<string[]>([])
  const [query, setQuery] = useState<string | null>(null)
  const [cursor, setCursor] = useState(0)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    cached ??= platform.fonts().catch(() => [])
    let live = true
    void cached.then((f) => live && setFonts(f))
    return () => {
      live = false
    }
  }, [platform])

  const open = query !== null
  const shown = useMemo(() => {
    const q = fold((query ?? '').trim())
    const list = q ? fonts.filter((f) => fold(f).includes(q)) : fonts
    return list.slice(0, MAX_SHOWN)
  }, [fonts, query])

  useEffect(() => {
    if (!open) return
    const down = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setQuery(null)
    window.addEventListener('pointerdown', down, true)
    return () => window.removeEventListener('pointerdown', down, true)
  }, [open])

  const choose = (f: string) => {
    onChange(f)
    setQuery(null)
  }

  return (
    <div className="font-field" ref={ref}>
      <input
        className="text"
        type="text"
        value={open ? query : value}
        placeholder={value}
        style={{ fontFamily: `"${value}", sans-serif` }}
        spellCheck={false}
        onFocus={() => {
          setQuery('')
          setCursor(0)
        }}
        onChange={(e) => {
          setQuery(e.target.value)
          setCursor(0)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            setQuery(null)
            ;(e.target as HTMLInputElement).blur()
          } else if (e.key === 'ArrowDown') {
            e.preventDefault()
            setCursor((c) => Math.min(shown.length - 1, c + 1))
          } else if (e.key === 'ArrowUp') {
            e.preventDefault()
            setCursor((c) => Math.max(0, c - 1))
          } else if (e.key === 'Enter') {
            const pick = shown[cursor] ?? query?.trim()
            if (pick) choose(pick)
            ;(e.target as HTMLInputElement).blur()
          }
        }}
      />
      {open ? (
        <div className="font-list">
          {shown.length ? (
            shown.map((f, i) => (
              <button
                key={f}
                className={`font-item${i === cursor ? ' hot' : ''}${f === value ? ' on' : ''}`}
                style={{ fontFamily: `"${f}", sans-serif` }}
                onPointerEnter={() => setCursor(i)}
                onPointerDown={(e) => {
                  e.preventDefault()
                  choose(f)
                }}
              >
                {f}
              </button>
            ))
          ) : (
            <div className="font-empty">{fonts.length ? '—' : '…'}</div>
          )}
        </div>
      ) : null}
    </div>
  )
}
