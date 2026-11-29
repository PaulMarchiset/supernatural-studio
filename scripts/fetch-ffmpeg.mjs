// Télécharge ffmpeg / ffprobe et les range dans src-tauri/binaries/ sous le
// nom attendu par Tauri (`bundle.externalBin`, cf. tauri.release.conf.json) :
//   Windows : ffmpeg-x86_64-pc-windows-msvc.exe   (build « essentials » de gyan.dev)
//   macOS   : ffmpeg-aarch64-apple-darwin, ffmpeg-x86_64-apple-darwin et
//             ffmpeg-universal-apple-darwin (les deux réunis avec lipo),
//             builds de ffmpeg.martin-riedl.de
// Copie aussi la licence de ffmpeg (GPL) dans binaries/ffmpeg-LICENSE.txt.
//
//   npm run ffmpeg            (utilisé par .github/workflows/release.yml)

import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync, chmodSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const ROOT = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
const OUT = join(ROOT, 'src-tauri', 'binaries')
const WIN_ZIP = 'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip'
const MAC_ZIP = (arch, tool) => `https://ffmpeg.martin-riedl.de/redirect/latest/macos/${arch}/release/${tool}.zip`

async function download(url, file) {
  const res = await fetch(url, { redirect: 'follow', headers: { 'User-Agent': 'supernatural-studio-build' } })
  if (!res.ok) throw new Error(`${url} : HTTP ${res.status}`)
  writeFileSync(file, Buffer.from(await res.arrayBuffer()))
  console.log(`téléchargé ${url} (${Math.round(statSync(file).size / 1e6)} Mo)`)
}

/** Premier fichier `name` trouvé sous `dir` (récursif). */
function find(dir, name) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    if (e.isFile() && e.name.toLowerCase() === name.toLowerCase()) return p
    if (e.isDirectory()) {
      const f = find(p, name)
      if (f) return f
    }
  }
  return null
}

function unzip(zip, dir) {
  mkdirSync(dir, { recursive: true })
  // tar (bsdtar) lit les .zip sous Windows 10+ ; unzip est présent sur macOS.
  if (process.platform === 'win32') execFileSync('tar', ['-xf', zip, '-C', dir])
  else execFileSync('unzip', ['-q', '-o', zip, '-d', dir])
}

async function windows(work) {
  const zip = join(work, 'ffmpeg.zip')
  await download(WIN_ZIP, zip)
  unzip(zip, join(work, 'x'))
  for (const tool of ['ffmpeg', 'ffprobe']) {
    const src = find(join(work, 'x'), `${tool}.exe`)
    if (!src) throw new Error(`${tool}.exe absent de l'archive`)
    copyFileSync(src, join(OUT, `${tool}-x86_64-pc-windows-msvc.exe`))
  }
  const license = find(join(work, 'x'), 'LICENSE') ?? find(join(work, 'x'), 'LICENSE.txt')
  if (license) copyFileSync(license, join(OUT, 'ffmpeg-LICENSE.txt'))
}

async function macos(work) {
  for (const tool of ['ffmpeg', 'ffprobe']) {
    // Une build universelle compile chaque architecture à part : Tauri veut un
    // binaire par cible (aarch64, x86_64), puis l'universel pour le paquet.
    const parts = []
    for (const [arch, triple] of [
      ['arm64', 'aarch64-apple-darwin'],
      ['amd64', 'x86_64-apple-darwin'],
    ]) {
      const zip = join(work, `${tool}-${arch}.zip`)
      await download(MAC_ZIP(arch, tool), zip)
      const dir = join(work, `${tool}-${arch}`)
      unzip(zip, dir)
      const bin = find(dir, tool)
      if (!bin) throw new Error(`${tool} absent de l'archive ${arch}`)
      const single = join(OUT, `${tool}-${triple}`)
      copyFileSync(bin, single)
      chmodSync(single, 0o755)
      parts.push(bin)
    }
    const out = join(OUT, `${tool}-universal-apple-darwin`)
    execFileSync('lipo', ['-create', ...parts, '-output', out])
    chmodSync(out, 0o755)
  }
  writeFileSync(
    join(OUT, 'ffmpeg-LICENSE.txt'),
    'ffmpeg (https://ffmpeg.org), builds de https://ffmpeg.martin-riedl.de — licence GPL v3 : https://www.gnu.org/licenses/gpl-3.0.txt\nSources : https://ffmpeg.org/download.html\n',
  )
}

mkdirSync(OUT, { recursive: true })
const work = mkdtempSync(join(tmpdir(), 'cfx-ffmpeg-'))
try {
  if (process.platform === 'win32') await windows(work)
  else if (process.platform === 'darwin') await macos(work)
  else throw new Error(`plateforme non prise en charge : ${process.platform}`)
  for (const f of readdirSync(OUT)) console.log(`  binaries/${f}`)
  if (!existsSync(join(OUT, 'ffmpeg-LICENSE.txt'))) console.warn('attention : licence de ffmpeg introuvable')
} finally {
  rmSync(work, { recursive: true, force: true })
}
