import assert from 'node:assert/strict'
import test from 'node:test'

import { firstHiddenSemester, scrollOffsetFor } from '../src/lib/curriculumBoardScroll.ts'

const columns = [1, 2, 3, 4, 5].map((semester) => ({ semester, left: (semester - 1) * 300, right: semester * 300 - 16 }))

test('M10 the board names the first semester cut off at its right edge', () => {
  assert.equal(firstHiddenSemester({ left: 0, right: 1000 }, columns), 4)
  assert.equal(firstHiddenSemester({ left: 0, right: 1500 }, columns), null)
  assert.equal(firstHiddenSemester({ left: 0, right: 300 }, columns), 2)
})

test('M10 a column that ends within one pixel of the edge counts as visible', () => {
  assert.equal(firstHiddenSemester({ left: 0, right: 599 }, columns.slice(0, 2)), null)
  assert.equal(firstHiddenSemester({ left: 0, right: 580 }, columns.slice(0, 2)), 2)
})

test('M10 scrolling to a semester puts its left edge on the left edge of the board', () => {
  assert.equal(scrollOffsetFor({ left: 100 }, { left: 700 }, 0), 600)
  assert.equal(scrollOffsetFor({ left: 100 }, { left: 400 }, 300), 600)
  assert.equal(scrollOffsetFor({ left: 100 }, { left: 20 }, 50), 0)
})

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { adminNav } from '../src/lib/navigation.ts'

const read = (path) => readFileSync(resolve(import.meta.dirname, '..', path), 'utf8')
const navLabel = (to) => adminNav.flatMap((entry) => ('children' in entry ? entry.children : [entry])).find((item) => item.to === to)?.label

test('M11 the screens of the monthly close carry the title of their sidebar entry', () => {
  for (const [to, page] of [['/upload', 'UploadPage'], ['/attendance', 'AttendancePage'], ['/practice-attendance', 'PracticeAttendancePage']]) {
    const label = navLabel(to)
    assert.ok(label, `${to} is in the menu`)
    assert.ok(read(`src/pages/${page}.tsx`).includes(`title="${label}"`), `${page} is titled «${label}»`)
  }
})

test('M11 the curriculum and the group opening are academic decisions', () => {
  const group = (label) => adminNav.find((entry) => 'children' in entry && entry.label === label).children.map((item) => item.to)
  for (const to of ['/curriculum', '/group-opening']) {
    assert.ok(group('Académico').includes(to), `${to} lives in Académico`)
    assert.ok(!group('Estudiantes').includes(to), `${to} left Estudiantes`)
  }
})
