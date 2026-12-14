import assert from 'node:assert/strict'
import test from 'node:test'

import { applyUpdate, isUpdateReady, registerServiceWorker } from '../src/lib/registerServiceWorker.ts'

// S4 with several SIPAD tabs open: the update store is module-level state, so each scenario registers afresh.

const flush = () => new Promise((done) => setTimeout(done, 0))

function openTab() {
  const listeners = {}
  const waiting = { state: 'installed', posted: [], postMessage: (message) => void waiting.posted.push(message) }
  const registration = { waiting, installing: null, addEventListener: () => undefined, update: async () => undefined }
  const container = { controller: {}, register: async () => registration, addEventListener: (type, handler) => void (listeners[type] = handler) }
  const reloads = []
  registerServiceWorker({ enabled: true, container, whenLoaded: (run) => run(), reload: () => reloads.push('reload') })
  return { listeners, waiting, registration, reloads }
}

test('S4: «Actualizar» in a second tab reloads after another tab already activated the update', async () => {
  const listeners = {}
  const waiting = { state: 'installed', posted: [], postMessage: (m) => void waiting.posted.push(m) }
  const registration = { waiting, installing: null, addEventListener: () => undefined, update: async () => undefined }
  const container = { controller: {}, register: async () => registration, addEventListener: (t, h) => void (listeners[t] = h) }
  const reloads = []
  registerServiceWorker({ enabled: true, container, whenLoaded: (run) => run(), reload: () => reloads.push('reload') })
  await flush()
  assert.equal(isUpdateReady(), true)
  waiting.state = 'activated'
  listeners.controllerchange()
  assert.deepEqual(reloads, [])
  applyUpdate()
  listeners.controllerchange?.()
  assert.deepEqual(reloads, ['reload'], 'the stale tab must reload onto the new version')
})

test('S4: the stale tab keeps its prompt until it reloads, and nothing is posted to the activated worker', async () => {
  const { listeners, waiting, reloads } = openTab()
  await flush()
  waiting.state = 'activated'
  listeners.controllerchange()
  assert.equal(isUpdateReady(), true, 'the prompt stays: this tab still runs the old version')
  assert.deepEqual(reloads, [])
  applyUpdate()
  assert.deepEqual(waiting.posted, [])
  assert.deepEqual(reloads, ['reload'])
})

test('S4: a controllerchange that already fired is enough, even if the worker object still reads as installed', async () => {
  const { listeners, waiting, reloads } = openTab()
  await flush()
  listeners.controllerchange()
  assert.deepEqual(reloads, [])
  applyUpdate()
  assert.deepEqual(waiting.posted, [])
  assert.deepEqual(reloads, ['reload'])
})

test('S4: the registration no longer having a waiting worker means another tab took it', async () => {
  const { registration, waiting, reloads } = openTab()
  await flush()
  registration.waiting = null
  applyUpdate()
  assert.deepEqual(waiting.posted, [])
  assert.deepEqual(reloads, ['reload'])
})

test('S4: a tab whose update is still waiting asks the worker to activate and reloads on controllerchange', async () => {
  const { listeners, waiting, reloads } = openTab()
  await flush()
  applyUpdate()
  assert.deepEqual(waiting.posted, [{ type: 'SKIP_WAITING' }])
  assert.deepEqual(reloads, [])
  listeners.controllerchange()
  listeners.controllerchange()
  assert.deepEqual(reloads, ['reload'], 'reloads exactly once')
})

test('S4: the first-install claim does not make a later update look already activated', async () => {
  const listeners = {}
  const registrationListeners = {}
  const installing = { state: 'installing', posted: [], listeners: {}, addEventListener: (t, h) => void (installing.listeners[t] = h), postMessage: (m) => void installing.posted.push(m) }
  const registration = { waiting: null, installing: null, addEventListener: (t, h) => void (registrationListeners[t] = h), update: async () => undefined }
  const container = { controller: null, register: async () => registration, addEventListener: (t, h) => void (listeners[t] = h) }
  const reloads = []
  registerServiceWorker({ enabled: true, container, whenLoaded: (run) => run(), reload: () => reloads.push('reload') })
  await flush()
  container.controller = {}
  listeners.controllerchange()
  registration.installing = installing
  registrationListeners.updatefound()
  installing.state = 'installed'
  registration.waiting = installing
  installing.listeners.statechange()
  assert.equal(isUpdateReady(), true)
  applyUpdate()
  assert.deepEqual(installing.posted, [{ type: 'SKIP_WAITING' }])
  assert.deepEqual(reloads, [])
})
