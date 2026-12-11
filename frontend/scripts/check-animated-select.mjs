import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import test from 'node:test'

const root = resolve(import.meta.dirname, '..')
const ui = join(root, 'src/components/ui')

function read(name) {
  const path = join(ui, name)
  assert.ok(existsSync(path), `src/components/ui/${name} is missing`)
  return readFileSync(path, 'utf8')
}

function exportedNames(code) {
  const exported = new Set()
  for (const match of code.matchAll(/export\s+(?:declare\s+)?(?:async\s+)?(?:function|const|class)\s+(\w+)/g)) {
    exported.add(match[1])
  }
  for (const block of code.matchAll(/export\s*\{([^}]*)\}/g)) {
    for (const part of block[1].split(',')) {
      const alias = part.trim().split(/\s+as\s+/).pop()
      if (alias) exported.add(alias.replace(/^type\s+/, ''))
    }
  }
  return exported
}

test('the shared select keeps every export and stays on Base UI', () => {
  const code = read('select.tsx')
  const exported = exportedNames(code)
  for (const symbol of [
    'Select', 'SelectTrigger', 'SelectValue', 'SelectPopup', 'SelectContent', 'SelectItem', 'SelectGroup',
    'SelectLabel', 'SelectSeparator', 'SelectGroupLabel', 'SelectButton', 'SelectPrimitive',
    'selectTriggerVariants', 'selectTriggerIconClassName',
  ]) {
    assert.ok(exported.has(symbol), `ui/select.tsx must export ${symbol}`)
  }
  assert.match(code, /from\s+['"]@base-ui\/react\/select['"]/)
  assert.match(code, /export const Select: typeof SelectPrimitive\.Root = SelectPrimitive\.Root/)
})

test('the popup keeps the Portal and Positioner so dialogs and sheets still host it', () => {
  const code = read('select.tsx')
  assert.match(code, /<SelectPrimitive\.Portal\b/)
  assert.match(code, /<SelectPrimitive\.Positioner\b/)
  assert.match(code, /className="z-50 select-none"/)
})

test('the trigger is a pill whose chevron rotates while the popup is open', () => {
  const code = read('select.tsx')
  assert.match(code, /rounded-full/)
  assert.match(code, /ChevronDownIcon/)
  assert.match(code, /in-data-popup-open:rotate-180/)
})

test('the panel drops out of the trigger with a scale, opacity and travel transition', () => {
  const code = read('select.tsx')
  assert.match(code, /data-starting-style:scale-/)
  assert.match(code, /data-starting-style:opacity-0/)
  assert.match(code, /data-ending-style:opacity-0/)
  assert.match(code, /data-\[side=bottom\]:data-starting-style:-translate-y-/)
  assert.match(code, /origin-\(--transform-origin\)/)
  assert.match(code, /alignItemWithTrigger = false/, 'the panel must drop below the trigger by default')
})

test('items glide a highlight between rows and mark the chosen one with a check', () => {
  const select = read('select.tsx')
  const highlight = read('select-highlight.tsx')
  assert.ok(exportedNames(highlight).has('SelectHighlight'))
  assert.match(highlight, /from\s+['"]motion\/react['"]/)
  assert.match(highlight, /layoutId=/)
  assert.match(select, /<SelectHighlight\b/)
  assert.match(select, /state\.highlighted/)
  assert.doesNotMatch(select, /data-highlighted:bg-accent/, 'the static highlight must be replaced by the gliding one')
  assert.match(select, /<SelectPrimitive\.ItemIndicator\b/)
  assert.match(select, /<SelectPrimitive\.ItemText\b/)
})

test('keyboard moves the highlight without a trailing spring', () => {
  const select = read('select.tsx')
  const highlight = read('select-highlight.tsx')
  assert.match(select, /onKeyDown/)
  assert.match(select, /onPointerMove/)
  assert.match(highlight, /instant/)
})

test('reduced motion turns the glide and the panel transition off', () => {
  const select = read('select.tsx')
  const highlight = read('select-highlight.tsx')
  assert.match(highlight, /use-reduced-motion/)
  assert.match(highlight, /duration:\s*0/)
  assert.match(select, /motion-reduce:transition-none/)
})

test('the select makes no sound and keeps the beUI MIT notice', () => {
  const select = read('select.tsx')
  const highlight = read('select-highlight.tsx')
  for (const code of [select, highlight]) {
    assert.doesNotMatch(code, /AudioContext|new Audio\(|useSound|\/sounds?\//i)
  }
  assert.match(highlight, /beUI[\s\S]*github\.com\/starc007\/ui-components[\s\S]*MIT/)
})
