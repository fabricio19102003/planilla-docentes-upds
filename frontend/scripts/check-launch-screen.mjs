import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

// S9: a branded UPDS Cobija launch screen paints from the first frame (inline, no bundle needed) until React replaces it.

const root = resolve(import.meta.dirname, '..')
const read = (path) => readFileSync(resolve(root, path), 'utf8')

const html = read('index.html')
const manifest = JSON.parse(read('public/manifest.webmanifest'))

const rootStart = html.indexOf('<div id="root">')
const moduleScript = html.indexOf('<script type="module" src="/src/main.tsx">')
// Everything between the opening of #root and the app bundle: the root div (with its launch markup) and the retry script tag.
const bodyBeforeBundle = html.slice(rootStart, moduleScript)
const styles = [...html.matchAll(/<style>([\s\S]*?)<\/style>/g)].map((match) => match[1]).join('\n')
const hex = '#[0-9a-f]{6}'

function lightLaunchBackground() {
  return styles.match(new RegExp(`--launch-bg:\\s*(${hex})`, 'i'))?.[1].toLowerCase()
}

function darkLaunchBackground() {
  return styles.match(new RegExp(`\\.dark[^{]*{[^}]*--launch-bg:\\s*(${hex})`, 'i'))?.[1].toLowerCase()
}

test('S9: the launch markup lives inside #root so React replaces it on mount', () => {
  assert.ok(rootStart > -1, '#root exists')
  assert.ok(moduleScript > rootStart, 'the app bundle loads after #root')
  const rootContent = html.slice(rootStart, moduleScript)
  assert.match(rootContent, /<div id="root">\s*<div id="sipad-launch"/)
  assert.match(rootContent, /role="status"/)
  assert.match(rootContent, /aria-label="Cargando UPDS Cobija"/)
})

test('S9: the launch screen shows the UPDS icon and the «UPDS Cobija» wordmark', () => {
  assert.match(bodyBeforeBundle, /<img[^>]*src="\/icons\/icon-192\.png"[^>]*alt=""/)
  assert.match(bodyBeforeBundle, /<img[^>]*width="\d+"[^>]*height="\d+"/, 'icon has explicit size so nothing shifts')
  assert.match(bodyBeforeBundle, />\s*UPDS Cobija\s*</)
})

test('S9: it is styled by an inline <style> in the head, not by external CSS or web fonts', () => {
  const head = html.slice(0, html.indexOf('</head>'))
  assert.ok(styles.includes('#sipad-launch'), 'inline <style> styles the launch screen')
  assert.ok(head.includes('<style>'), 'the <style> is in the head, so it blocks the first paint')
  assert.doesNotMatch(html, /<link[^>]*rel="stylesheet"/i)
  assert.doesNotMatch(html, /@import|@font-face|fonts\.googleapis|fonts\.gstatic/i)
  assert.doesNotMatch(bodyBeforeBundle, /<link/i)
  assert.doesNotMatch(styles, /url\(\s*['"]?https?:/i)
  assert.match(styles, /font-family:[^;]*system-ui/)
  assert.doesNotMatch(styles, /Geist|Inter\b/, 'no webfont that arrives with the bundle')
})

test('S9: light and dark versions, dark following the .dark class of the theme script', () => {
  assert.match(lightLaunchBackground() ?? '', new RegExp(`^${hex}$`))
  assert.match(darkLaunchBackground() ?? '', new RegExp(`^${hex}$`))
  assert.notEqual(lightLaunchBackground(), darkLaunchBackground())
  assert.match(styles, /html\.dark\s*#sipad-launch|\.dark\s+#sipad-launch|html\.dark\s*{/)
  assert.match(styles, /html\s*{[^}]*background:\s*var\(--launch-bg\)|html\s*{[^}]*background(-color)?:\s*#/i, 'the page itself is painted, not left to the UA canvas')
  const themeTag = '<script src="/theme-init.js"></script>'
  assert.match(read('public/theme-init.js'), /classList\.toggle\(\s*'dark'/)
  assert.ok(html.indexOf(themeTag) > -1 && html.indexOf(themeTag) < html.indexOf('<style>'), 'the theme class is set before the launch styles are evaluated')
})

test('S9: the dark launch background is the app dark canvas, the light one the app light canvas', () => {
  assert.equal(lightLaunchBackground(), '#eff7fe')
  assert.equal(darkLaunchBackground(), '#050d17')
})

test('S9: the progress indicator is CSS-only and stops under prefers-reduced-motion', () => {
  assert.match(styles, /@keyframes\s+sipad-launch-progress/)
  assert.match(styles, /animation:[^;]*sipad-launch-progress/)
  const reduced = styles.match(/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*{([\s\S]*?})\s*}/)
  assert.ok(reduced, 'a reduced-motion rule exists')
  assert.match(reduced[1], /animation:\s*none/)
})

test('S9: it is centred, fixed, and safe on a 320 px phone', () => {
  assert.match(styles, /#sipad-launch\s*{[^}]*position:\s*fixed/)
  assert.match(styles, /#sipad-launch\s*{[^}]*inset:\s*0/)
  assert.match(styles, /#sipad-launch\s*{[^}]*place-items:\s*center|#sipad-launch\s*{[^}]*align-items:\s*center/)
  assert.match(styles, /#sipad-launch\s*{[^}]*overflow:\s*hidden/)
})

test('S9: when the bundle does not arrive, a «Reintentar» link appears after about 12 s and reloads', () => {
  assert.match(bodyBeforeBundle, /<a[^>]*id="sipad-launch-retry"[^>]*hidden[^>]*>\s*Reintentar\s*<\/a>/)
  assert.match(bodyBeforeBundle, /<script src="\/launch-retry\.js"><\/script>/, 'a same-origin script file drives the fallback (the CSP allows no inline script)')
  const retryScript = read('public/launch-retry.js')
  assert.match(retryScript, /setTimeout\([\s\S]*,\s*12000\)/)
  assert.match(retryScript, /sipad-launch-retry/)
  assert.match(retryScript, /location\.reload\(\)/)
  assert.match(retryScript, /preventDefault/)
})

test('S9: the manifest splash background is the launch screen light background', () => {
  assert.equal(manifest.background_color.toLowerCase(), lightLaunchBackground())
})

test('S9: the theme script is still the first script and runs before the bundle', () => {
  const first = html.match(/<script\b[^>]*>/)[0]
  assert.equal(first, '<script src="/theme-init.js">')
  assert.match(read('public/theme-init.js'), /sipad-theme/)
  assert.ok(html.indexOf(first) < html.indexOf('src="/src/main.tsx"'))
  assert.doesNotMatch(html, /<script>/, 'no inline script is left in index.html')
})

test('S9: the offline page uses the same light and dark backgrounds', () => {
  const offline = read('public/offline.html')
  assert.match(offline, new RegExp(`--canvas:\\s*${lightLaunchBackground()}`, 'i'))
  assert.match(offline, new RegExp(`--canvas:\\s*${darkLaunchBackground()}`, 'i'))
  assert.doesNotMatch(offline, /--canvas:\s*#070e18/i)
})
