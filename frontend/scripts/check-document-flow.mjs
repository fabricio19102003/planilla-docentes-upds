import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

import { es } from '../src/i18n/student/es.ts'
import { ptBR } from '../src/i18n/student/pt-BR.ts'
import { flowHint, flowSteps, historyTrail, legalPart, resumeStep, shownStep, sideList } from '../src/lib/documentFlow.ts'
import { createDraftStore } from '../src/lib/documentDraft.ts'

const state = (over = {}) => ({
  kind: 'migratorio', alternative: 'visto_fronterizo', sides: 2, files: { front: false, back: false },
  consent: false, declaration: false, ...over,
})

// C21: the accepted texts and their versions do not change by a character without a new consent version.
const LEGAL = /^(msc\.consent|ced\.consent|msc\.declare|msc\.terms\.|ced\.terms\.)/
const PINNED = {
  es: '7705533f37747d21081f9378c3913e565c2f0071e8996bdbad152df4fbf01c8e',
  'pt-BR': 'f808ef12288e7652150124ab421392846aec6c9dc1d299c7b0090366f74f8696',
}

test('C21 the legal texts are pinned in both languages', () => {
  for (const [lang, dictionary] of [['es', es], ['pt-BR', ptBR]]) {
    const keys = Object.keys(dictionary).filter((key) => LEGAL.test(key)).sort()
    const hash = createHash('sha256').update(JSON.stringify(keys.map((key) => [key, dictionary[key]]))).digest('hex')
    assert.equal(keys.length, 10)
    assert.equal(hash, PINNED[lang], `${lang}: a legal text changed`)
  }
})

test('C21 the consent versions are pinned too', () => {
  const service = readFileSync(resolve(import.meta.dirname, '../../backend/app/services/migration_submissions.py'), 'utf8')
  assert.match(service, /CONSENT_VERSIONS = \{MIGRATORY_KIND: "2026-12\.2", CEDULA_KIND: "cedula-2026-12"\}/)
})

test('C20 the steps follow the sides of the chosen document', () => {
  assert.deepEqual(sideList(2), ['front', 'back'])
  assert.deepEqual(sideList(1), ['front'])
  assert.deepEqual(flowSteps('migratorio', 2), ['doc', 'front', 'back', 'read', 'consent', 'declaration', 'review'])
  assert.deepEqual(flowSteps('migratorio', 1), ['doc', 'front', 'read', 'consent', 'declaration', 'review'])
  assert.deepEqual(flowSteps('cedula', 2), ['front', 'back', 'read', 'consent', 'declaration', 'review'])
  // Before choosing, the sides are one step still unnamed.
  assert.equal(flowSteps('migratorio', null).length, 6)
})

test('C20 the flow resumes at the first thing missing', () => {
  assert.equal(resumeStep(state({ alternative: null, sides: null })), 'doc')
  assert.equal(resumeStep(state()), 'front')
  assert.equal(resumeStep(state({ files: { front: true, back: false } })), 'back')
  assert.equal(resumeStep(state({ files: { front: true, back: true } })), 'consent')
  assert.equal(resumeStep(state({ files: { front: true, back: true }, consent: true })), 'declaration')
  assert.equal(resumeStep(state({ files: { front: true, back: true }, consent: true, declaration: true })), 'review')
  assert.equal(resumeStep(state({ sides: 1, files: { front: true, back: false } })), 'consent')
})

test('C20 a step that does not exist for this draft shows the nearest one that does', () => {
  assert.equal(shownStep('review', state({ alternative: null, sides: null })), 'doc')
  assert.equal(shownStep('back', state({ sides: 1 })), 'front')
  assert.equal(shownStep('doc', state({ kind: 'cedula', alternative: 'cedula_identidad' })), 'front')
  assert.equal(shownStep('consent', state()), 'consent')
})

test('C20 opening at a later step leaves every earlier one behind it, so back goes one step', () => {
  assert.deepEqual(historyTrail('back', flowSteps('migratorio', 2)), ['doc', 'front', 'back'])
  assert.deepEqual(historyTrail('front', flowSteps('cedula', 2)), ['front'])
})

test('C20 the send button names the one thing missing', () => {
  assert.equal(flowHint(state({ alternative: null, sides: null })), 'msc.pickFirst')
  assert.equal(flowHint(state()), 'doc.pickFront')
  assert.equal(flowHint(state({ files: { front: true, back: false } })), 'doc.pickBack')
  assert.equal(flowHint(state({ sides: 1 })), 'msc.pickFile')
  assert.equal(flowHint(state({ files: { front: true, back: true } })), 'msc.acceptConsent')
  assert.equal(flowHint(state({ files: { front: true, back: true }, consent: true })), 'msc.acceptDeclaration')
  assert.equal(flowHint(state({ files: { front: true, back: true }, consent: true, declaration: true })), null)
})

const file = (name, type = 'image/png') => ({ name, type, size: 10 })

function store() {
  const made = []
  const revoked = []
  const draft = createDraftStore({
    create: (value) => { made.push(value.name); return `blob:${made.length}` },
    revoke: (url) => revoked.push(url),
  })
  return { draft, made, revoked }
}

test('C20 thumbnails are made for images only and released when replaced or reset', () => {
  const { draft, made, revoked } = store()
  draft.setFile('front', file('a.png'))
  draft.setFile('back', file('b.pdf', 'application/pdf'))
  assert.deepEqual(made, ['a.png'])
  assert.equal(draft.get().files.back.url, null)
  draft.setFile('front', file('c.png'))
  assert.deepEqual(revoked, ['blob:1'])
  draft.reset()
  assert.deepEqual(revoked, ['blob:1', 'blob:2'])
  assert.equal(draft.get().files.front, null)
})

test('C20 a refused file keeps the previous one and says why on its side', () => {
  const { draft } = store()
  draft.setFile('front', file('a.png'))
  draft.refuse('front', 'no')
  assert.equal(draft.get().files.front.file.name, 'a.png')
  assert.equal(draft.get().problems.front, 'no')
  draft.setFile('front', file('b.png'))
  assert.equal(draft.get().problems.front, null)
})

test('C20 the draft is kept for its student only', () => {
  const { draft, revoked } = store()
  draft.claim('one')
  draft.setFile('front', file('a.png'))
  draft.claim('one')
  assert.ok(draft.get().files.front)
  draft.claim('two')
  assert.equal(draft.get().files.front, null)
  assert.deepEqual(revoked, ['blob:1'])
})

test('C20 a second send is refused while one is running, and a failure keeps the files', async () => {
  const { draft } = store()
  draft.setFile('front', file('a.png'))
  let fail
  const calls = []
  const send = () => { calls.push(1); return new Promise((_resolve, reject) => { fail = reject }) }
  const first = draft.send(send, () => 'sin red')
  await draft.send(send, () => 'sin red')
  assert.equal(calls.length, 1)
  assert.equal(draft.get().sending, true)
  fail(new Error('network'))
  await first
  assert.deepEqual([draft.get().sending, draft.get().failure, draft.get().files.front.file.name], [false, 'sin red', 'a.png'])
  await draft.send(async () => ({ id: 7 }), () => 'sin red')
  assert.deepEqual([draft.get().sentId, draft.get().files.front, draft.get().failure], [7, null, null])
})

test('C21 titling a part for layout keeps every word of its text', () => {
  for (const [key, text] of Object.entries(es).filter(([key]) => /^(msc|ced)\.terms\.(?!open)/.test(key))) {
    const { title, body } = legalPart(text)
    assert.ok(title, key)
    assert.equal(`**${title}** ${body}`, text, key)
  }
})
