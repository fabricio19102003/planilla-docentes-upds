import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import process from 'node:process'

// Run as a browser in Bolivia would: a timestamp without a zone must not be read as local time.
process.env.TZ = 'America/La_Paz'

const {
  formatDateInBolivia,
  formatDateTimeInBolivia,
  formatShortDateInBolivia,
  getTodayInBolivia,
  parseServerTime,
} = await import('../src/lib/boliviaDates.ts')

assert.equal(formatDateInBolivia('2026-06-05'), '05/06/2026')
assert.equal(formatShortDateInBolivia('2026-06-05'), '05/06')
assert.equal(formatShortDateInBolivia(null), '—')
assert.equal(getTodayInBolivia(new Date('2026-06-04T03:59:59.000Z')), '2026-06-03')
assert.equal(getTodayInBolivia(new Date('2026-06-04T04:00:00.000Z')), '2026-06-04')

// The API sends UTC without a zone suffix: 00:30 UTC of the 25th is still the 24th at 20:30 in Cobija.
for (const value of ['2026-12-25T00:30:00', '2026-12-25 00:30:00.123456', '2026-12-25T00:30:00Z', '2026-12-25T00:30:00+00:00']) {
  assert.equal(formatDateInBolivia(value), '24/12/2026', value)
  assert.equal(formatShortDateInBolivia(value), '24/12', value)
  assert.match(formatDateTimeInBolivia(value), /^24\/12\/2026 20:30$/, value)
}
assert.equal(parseServerTime('2026-12-25T00:30:00').toISOString(), '2026-12-25T00:30:00.000Z')

// No screen may turn a timestamp into a day on its own: the Bolivia helpers are the only way.
const FORBIDDEN = [
  [/\.toLocale(Date|Time)String\(/, 'formats a date with the browser zone'],
  [/new Date\([^()]*\)\s*\.toLocaleString\(/, 'formats a date with the browser zone'],
  [/_(at|date)\b[?!)]{0,3}\.(slice|substring|split)\(/, 'cuts a timestamp as if it were a day'],
  [/new Date\((dateStr|iso|isoStr|dt|value)\)/, 'reads a server time as local time'],
]
const ALLOWED = new Set(['lib/boliviaDates.ts'])
const root = new URL('../src/', import.meta.url)
const problems = []
for (const path of readdirSync(root, { recursive: true })) {
  if (!/\.tsx?$/.test(path) || ALLOWED.has(path)) continue
  const source = readFileSync(new URL(path, root), 'utf8')
  source.split('\n').forEach((text, index) => {
    for (const [pattern, why] of FORBIDDEN) if (pattern.test(text)) problems.push(`src/${path}:${index + 1} ${why}: ${text.trim()}`)
  })
  for (const [call] of source.matchAll(/Intl\.DateTimeFormat\([^)]*\)/g)) {
    if (!call.includes('timeZone')) problems.push(`src/${path} Intl.DateTimeFormat without timeZone`)
  }
}
assert.deepEqual(problems, [])

console.log('Bolivia date regression checks passed')
