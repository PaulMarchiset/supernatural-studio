// Petits états d'interface mémorisés entre les sessions (largeur des panneaux…).

import { useState } from 'react'

export function usePersistedNumber(key: string, initial: number): [number, (v: number) => void] {
  const [v, setV] = useState(() => {
    const s = Number(localStorage.getItem(key))
    return Number.isFinite(s) && s > 0 ? s : initial
  })
  return [
    v,
    (n: number) => {
      setV(n)
      localStorage.setItem(key, String(Math.round(n)))
    },
  ]
}
