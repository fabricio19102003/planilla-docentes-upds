import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'

// Stamps dist/sw.js with a build id so a deploy that changes the shell installs a new worker (and a new cache).
// The id hashes everything the shell is made of or the worker serves: the page, the offline page, the manifest,
// the icons and the unstamped worker itself.

export const PLACEHOLDER = '__BUILD_ID__'
const SHELL_FILES = ['index.html', 'offline.html', 'manifest.webmanifest', 'sw.js']
const SHELL_DIRS = ['icons']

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
