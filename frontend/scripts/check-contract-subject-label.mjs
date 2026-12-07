import assert from 'node:assert/strict'
import test from 'node:test'

import { contractSubjectLabel } from '../src/lib/contractSubjectLabel.ts'

test('a practice or theory subject states its activity', () => {
  assert.equal(contractSubjectLabel('Anatomía Humana I', 'practice'), 'Anatomía Humana I Práctica')
  assert.equal(contractSubjectLabel('Anatomía Humana I', 'theory'), 'Anatomía Humana I Teórica')
})

test('a PRACTICA suffix of the designation is not repeated', () => {
  assert.equal(contractSubjectLabel('ANATOMÍA HUMANA I PRACTICA', 'practice'), 'ANATOMÍA HUMANA I Práctica')
  assert.equal(
    contractSubjectLabel('INTRODUCCIÓN A LA CIRUGÍA I - PRACTICA', 'practice'),
    'INTRODUCCIÓN A LA CIRUGÍA I Práctica',
  )
  assert.equal(contractSubjectLabel('Anatomía Humana I práctica', 'practice'), 'Anatomía Humana I Práctica')
})
