import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

import { THEME_STORAGE_KEY, readStoredPreference, resolveTheme } from '../src/lib/theme.ts'

// S9: dark mode toggle Claro / Oscuro / Sistema. Default follows the OS, remembered per browser.

const root = resolve(import.meta.dirname, '..')
const read = (path) => readFileSync(resolve(root, path), 'utf8')
const storageWith = (value) => ({ getItem: (key) => (key === THEME_STORAGE_KEY ? value : null) })

test('the preference is remembered under the sipad-theme key', () => {
  assert.equal(THEME_STORAGE_KEY, 'sipad-theme')
})

test('nothing stored defaults to system', () => {
  assert.equal(readStoredPreference(storageWith(null)), 'system')
})

test('a stored light, dark or system value is kept', () => {
  assert.equal(readStoredPreference(storageWith('light')), 'light')
  assert.equal(readStoredPreference(storageWith('dark')), 'dark')
  assert.equal(readStoredPreference(storageWith('system')), 'system')
})

test('an invalid stored value falls back to system', () => {
  assert.equal(readStoredPreference(storageWith('blue')), 'system')
  assert.equal(readStoredPreference(storageWith('')), 'system')
})

test('unavailable storage falls back to system', () => {
  assert.equal(readStoredPreference(null), 'system')
  assert.equal(readStoredPreference({ getItem: () => { throw new Error('denied') } }), 'system')
})

test('light and dark ignore the OS preference', () => {
  assert.equal(resolveTheme('light', true), 'light')
  assert.equal(resolveTheme('light', false), 'light')
  assert.equal(resolveTheme('dark', true), 'dark')
  assert.equal(resolveTheme('dark', false), 'dark')
})

test('system follows the OS preference', () => {
  assert.equal(resolveTheme('system', true), 'dark')
  assert.equal(resolveTheme('system', false), 'light')
})

test('index.html applies the theme before React loads, without a flash', () => {
  const html = read('index.html')
  const tag = html.match(/<script src="\/theme-init\.js"><\/script>/)
  assert.ok(tag, 'a blocking classic script file (no defer/async/module) applies the theme: the CSP allows no inline script')
  assert.ok(html.indexOf(tag[0]) < html.indexOf('src="/src/main.tsx"'), 'the theme script runs before the app bundle')
  assert.ok(html.indexOf(tag[0]) < html.indexOf('<style>'), 'and before the launch screen is painted')
  assert.doesNotMatch(html, /<script>/, 'no inline script')
  const script = read('public/theme-init.js')
  assert.match(script, /sipad-theme/)
  assert.match(script, /prefers-color-scheme: dark/)
  assert.match(script, /classList\.toggle\(\s*'dark'/)
  assert.match(script, /colorScheme/)
  assert.match(script, /try\s*{[\s\S]*catch/)
})

test('the provider wraps the app and follows OS changes live', () => {
  assert.match(read('src/main.tsx'), /<ThemeProvider>[\s\S]*<App \/>[\s\S]*<\/ThemeProvider>/)
  const context = read('src/context/ThemeContext.tsx')
  assert.match(context, /prefers-color-scheme: dark/)
  assert.match(context, /addEventListener\('change'/)
  assert.match(context, /removeEventListener\('change'/)
  assert.match(context, /THEME_STORAGE_KEY/)
})

test('the staff header and the student band render the toggle', () => {
  assert.match(read('src/components/layout/Header.tsx'), /<ThemeToggle\b/)
  const student = read('src/pages/student/StudentPortalLayout.tsx')
  assert.match(student, /<ThemeToggle\b[^>]*variant="brand"/)
})

test('the toggle offers Claro, Oscuro and Sistema with accessible labels and stays token-only', () => {
  const toggle = read('src/components/layout/ThemeToggle.tsx')
  for (const label of ['Claro', 'Oscuro', 'Sistema']) assert.match(toggle, new RegExp(label))
  // «Tema: Claro» by default; the student portal passes translated labels.
  assert.match(toggle, /title: 'Tema'/)
  assert.match(toggle, /\$\{labels\.title\}: \$\{current\.label\}/)
  assert.match(toggle, /aria-label/)
  assert.doesNotMatch(toggle, /#[0-9a-fA-F]{3,8}\b/)
  assert.doesNotMatch(toggle, /gradient/)
})

test('the dark theme defines its own brand, sidebar and canvas tokens', () => {
  const css = read('src/index.css')
  const dark = css.match(/\n\.dark \{([\s\S]*?)\n\}/)?.[1] ?? ''
  for (const token of ['--brand', '--brand-strong', '--brand-foreground', '--canvas', '--sidebar', '--border']) {
    assert.match(dark, new RegExp(`${token}:`), `${token} in .dark`)
  }
  assert.doesNotMatch(dark, /--canvas: var\(--background\)/, 'canvas is distinct from the card surface')
})
