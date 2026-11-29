// Vérifie les règles d'import entre modules (une responsabilité par dossier).
// Lancé par `npm run lint`. Sort en erreur à la première violation listée.
//
// Chaque règle : un module source (préfixe de chemin sous src/) → la liste des
// préfixes qu'il a le droit d'importer. `{self}` = son propre dossier d'effet
// ou d'outil. Les paquets npm sont refusés sauf mention explicite.

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'src')

/** @type {{ from: RegExp, allow: (string|RegExp)[], packages?: RegExp }[]} */
const RULES = [
  { from: /^lib\//, allow: ['lib/'] },
  { from: /^shaderlib\//, allow: ['shaderlib/', 'lib/'] },
  { from: /^document\//, allow: ['document/', 'lib/', 'platform/types.ts'] },
  { from: /^platform\//, allow: ['platform/', 'lib/'], packages: /^@tauri-apps\// },
  { from: /^effects\/contract\.ts$/, allow: ['document/params.ts'] },
  { from: /^effects\/registry\.ts$/, allow: ['effects/', 'document/params.ts'] },
  // Un effet : son dossier, le contrat, lib et shaderlib. Jamais un autre effet ni le moteur.
  { from: /^effects\/[^/]+\//, allow: ['{self}', 'effects/contract.ts', 'lib/', 'shaderlib/'] },
  { from: /^engine\//, allow: ['engine/', 'document/', 'effects/contract.ts', 'effects/registry.ts', 'lib/', 'shaderlib/'] },
  { from: /^media\//, allow: ['media/', 'document/', 'lib/', 'platform/types.ts'] },
  { from: /^tools\/contract\.ts$/, allow: ['document/', 'lib/'] },
  { from: /^tools\/registry\.ts$/, allow: ['tools/', 'document/params.ts'] },
  // Code partagé entre outils (src/tools/_kit/), ignoré par le registre.
  { from: /^tools\/_kit\//, allow: ['tools/_kit/', 'tools/contract.ts', 'document/', 'lib/'] },
  // Un outil : son dossier, le contrat, le kit commun, le document et lib. Jamais un autre outil, le GL ou l'UI.
  { from: /^tools\/[^/]+\//, allow: ['{self}', 'tools/contract.ts', 'tools/_kit/', 'document/', 'lib/'] },
  {
    from: /^ui\//,
    allow: [
      'ui/',
      'document/',
      'lib/',
      'effects/registry.ts',
      'effects/contract.ts',
      'tools/registry.ts',
      'tools/contract.ts',
      'engine/api.ts',
      'platform/types.ts',
    ],
    // React et les polices embarquées (@fontsource).
    packages: /^(react(-dom)?(\/|$)|@fontsource)/,
  },
  { from: /^app\//, allow: [/.*/], packages: /^react(-dom)?(\/|$)/ },
  { from: /^vite-env\.d\.ts$/, allow: [], packages: /^vite\// },
]

const files = []
const walk = (d) => {
  for (const name of readdirSync(d)) {
    const p = join(d, name)
    if (statSync(p).isDirectory()) walk(p)
    else if (/\.(ts|tsx)$/.test(name)) files.push(p)
  }
}
walk(root)

const IMPORT_RE = /(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g

const errors = []
for (const file of files) {
  const rel = relative(root, file).split(sep).join('/')
  if (/\.test\.tsx?$/.test(rel)) continue
  const rule = RULES.find((r) => r.from.test(rel))
  if (!rule) {
    errors.push(`${rel} : aucun module ne correspond (ajouter une règle dans scripts/check-boundaries.mjs)`)
    continue
  }
  const self = rel.match(/^(effects|tools)\/[^/]+\//)?.[0]
  const text = readFileSync(file, 'utf8').replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')
  for (const m of text.matchAll(IMPORT_RE)) {
    const spec = m[1] ?? m[2]
    if (spec.startsWith('.')) {
      let target = relative(root, resolve(dirname(file), spec.replace(/\?raw$/, ''))).split(sep).join('/')
      if (!/\.(ts|tsx|frag|glsl|vert|css|json)$/.test(target)) {
        try {
          target = statSync(join(root, target)).isDirectory() ? `${target}/index.ts` : target
        } catch {
          target = `${target}.ts`
        }
      }
      if (target.startsWith('..')) {
        errors.push(`${rel} → ${spec} : import hors de src/`)
        continue
      }
      const ok = rule.allow.some((a) =>
        a instanceof RegExp ? a.test(target) : a === '{self}' ? !!self && target.startsWith(self) : target === a || target.startsWith(a),
      )
      // Les styles et shaders sont des ressources locales.
      const asset = /\.(css|frag|glsl|vert)$/.test(target) && (target.startsWith(rel.replace(/[^/]+$/, '')) || (self && target.startsWith(self)))
      if (!ok && !asset) errors.push(`${rel} → ${target}`)
    } else if (!(rule.packages && rule.packages.test(spec))) {
      errors.push(`${rel} → paquet "${spec}" non autorisé ici`)
    }
  }
}

if (errors.length) {
  console.error(`✗ ${errors.length} import(s) interdit(s) :\n  ${errors.join('\n  ')}`)
  process.exit(1)
}
console.log(`✓ frontières respectées (${files.length} fichiers)`)
