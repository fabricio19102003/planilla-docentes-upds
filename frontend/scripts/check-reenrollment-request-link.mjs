import assert from 'node:assert/strict'
import test from 'node:test'

import { requestIdFromParams, requestPath, withoutRequestParams } from '../src/lib/reenrollmentRequestLink.ts'
import { requestLinkPath } from '../src/lib/academicRecordsState.ts'
import { toSearchGroups } from '../src/lib/globalSearch.ts'

const params = (query) => new URLSearchParams(query)

test('a request is opened with ?request=<id>', () => {
  assert.equal(requestPath(41), '/reenrollment?request=41')
  assert.equal(requestIdFromParams(params('request=41')), 41)
})

test('the old ?solicitud=<id> links keep opening the request', () => {
  assert.equal(requestIdFromParams(params('solicitud=41')), 41)
})

test('request wins over solicitud when a link carries both', () => {
  assert.equal(requestIdFromParams(params('solicitud=7&request=41')), 41)
})

test('a missing, empty or invalid id opens nothing', () => {
  for (const query of ['', 'request=', 'request=abc', 'request=0', 'request=-3', 'request=1.5', 'solicitud=abc']) {
    assert.equal(requestIdFromParams(params(query)), null, query)
  }
})

test('an invalid request id does not hide a valid solicitud one', () => {
  assert.equal(requestIdFromParams(params('request=abc&solicitud=41')), 41)
})

test('closing the sheet drops both parameters and keeps the others', () => {
  assert.equal(withoutRequestParams(params('request=41&solicitud=41&tab=requests')).toString(), 'tab=requests')
  assert.equal(withoutRequestParams(params('solicitud=41')).toString(), '')
})

test('the producers (student file and top-bar search) emit the one parameter', () => {
  assert.equal(requestLinkPath({ request_id: 41 }), '/reenrollment?request=41')
  const groups = toSearchGroups({
    academic_period: 'II/2026', teachers: [], subjects: [], groups: [], students: [],
    requests: [{ id: 9, full_name: 'A B', document_number: 'I-1', status: 'pendiente', term_code: 'I/2027' }],
  })
  assert.equal(groups.find((group) => group.value === 'Solicitudes de rematrícula').items[0].to, '/reenrollment?request=9')
})
