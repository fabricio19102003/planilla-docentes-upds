import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'

// Stamps dist/sw.js with a build id so a deploy that changes the shell installs a new worker (and a new cache).
// The id hashes everything the shell is made of or the worker serves: the page, the offline page, the manifest,
// the icons, the four small scripts the two pages load from public/ (the CSP allows no inline scripts) and the unstamped
// worker itself, plus the names of the hashed files in assets/ (the lazy route chunks):
// a name carries the hash of its content, so a deploy that adds, removes or changes any chunk gets a new id even when
// the entry chunk that imports it did not change.

export const PLACEHOLDER = '__BUILD_ID__'
const SHELL_FILES = [
  'index.html',
  'offline.html',
  'manifest.webmanifest',
  'sw.js',
  'theme-init.js',
  'launch-retry.js',
  'offline-theme.js',
  'offline-retry.js',
]
const SHELL_DIRS = ['icons']
const HASHED_DIR = 'assets'

function filesUnder(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? filesUnder(join(dir, entry.name)) : [join(dir, entry.name)],
  )
}

export function buildId(dist) {
  const files = [...SHELL_FILES.map((name) => join(dist, name)), ...SHELL_DIRS.flatMap((name) => filesUnder(join(dist, name)))]
  const hash = createHash('sha256')
  for (const file of files.sort()) {
    hash.update(relative(dist, file)).update('\0').update(readFileSync(file)).update('\0')
  }
  // Names only: a hashed file name already is the hash of its content.
  const assets = existsSync(join(dist, HASHED_DIR)) ? filesUnder(join(dist, HASHED_DIR)) : []
  for (const file of assets.sort()) hash.update(relative(dist, file)).update('\0')
  return hash.digest('hex').slice(0, 12)
}

export function stampServiceWorker(dist) {
  const swPath = join(dist, 'sw.js')
  const source = readFileSync(swPath, 'utf8')
  if (!source.includes(PLACEHOLDER)) throw new Error(`${PLACEHOLDER} not found in ${swPath}: nothing to stamp`)
  const id = buildId(dist)
  writeFileSync(swPath, source.replaceAll(PLACEHOLDER, id))
  return id
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    console.log(`sw.js stamped with build id ${stampServiceWorker(process.argv[2] ?? 'dist')}`)
  } catch (error) {
    console.error(error.message)
    process.exit(1)
  }
}
