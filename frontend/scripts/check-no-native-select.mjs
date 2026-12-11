import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import test from 'node:test'

const root = resolve(import.meta.dirname, '..')
const src = join(root, 'src')

function sourceFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sourceFiles(path)
    return /\.(tsx?|jsx?)$/.test(entry.name) ? [path] : []
  })
}

test('no native <select> remains in frontend/src: every dropdown uses the shared Select', () => {
  const offenders = []
  for (const file of sourceFiles(src)) {
    readFileSync(file, 'utf8').split('\n').forEach((line, index) => {
      if (/<select[\s>]/.test(line)) offenders.push(`${relative(root, file)}:${index + 1}`)
    })
  }
  assert.deepEqual(offenders, [], `Use @/components/ui/select instead of a native select:\n${offenders.join('\n')}`)
})
