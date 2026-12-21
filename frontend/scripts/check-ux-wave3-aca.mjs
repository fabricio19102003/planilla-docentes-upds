import assert from 'node:assert/strict'
import test from 'node:test'

import { SUBJECT_COLOR_COUNT, subjectColor } from '../src/lib/academicScheduleGrid.ts'
import { blockCountLabel, publishedBlockWhen } from '../src/lib/publicationHistory.ts'
import { scrollEdges } from '../src/lib/scrollEdges.ts'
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

test('B2 subject colours are theme tokens: the grid never carries a literal colour', () => {
  const grid = subjectColor('Anatomía')
  assert.deepEqual([grid.background, grid.border, grid.text], [`var(--${grid.token}-bg)`, `var(--${grid.token}-border)`, `var(--${grid.token}-text)`])
  for (const name of ['Anatomía Humana I', 'Fisiología I', 'X', '']) {
    assert.match(subjectColor(name).token, new RegExp(`^subject-(${Array.from({ length: SUBJECT_COLOR_COUNT }, (_, index) => index).join('|')})$`))
  }
})

test('B2 index.css defines every subject token for the light and the dark theme', () => {
  const css = read('src/index.css')
  const block = (selector) => {
    const start = css.indexOf(`\n${selector} {\n  --subject-0-bg`)
    assert.ok(start >= 0, `${selector} subject block`)
    return css.slice(start, css.indexOf('\n}', start))
  }
  for (const selector of [':root', '.dark']) {
    const body = block(selector)
    for (let index = 0; index < SUBJECT_COLOR_COUNT; index += 1) {
      for (const part of ['bg', 'border', 'text']) assert.match(body, new RegExp(`--subject-${index}-${part}: `), `${selector} --subject-${index}-${part}`)
    }
    assert.doesNotMatch(body, /#[0-9a-fA-F]{3,8}\b/, `${selector} uses palette variables, not literals`)
  }
  assert.doesNotMatch(read('src/lib/academicScheduleGrid.ts'), /#[0-9a-fA-F]{6}\b/)
})

test('B4 a scroller is shaded only on the sides that still hide content', () => {
  assert.deepEqual(scrollEdges({ scrollLeft: 0, clientWidth: 390, scrollWidth: 900 }), { start: false, end: true })
  assert.deepEqual(scrollEdges({ scrollLeft: 200, clientWidth: 390, scrollWidth: 900 }), { start: true, end: true })
  assert.deepEqual(scrollEdges({ scrollLeft: 510, clientWidth: 390, scrollWidth: 900 }), { start: true, end: false })
  assert.deepEqual(scrollEdges({ scrollLeft: 0, clientWidth: 900, scrollWidth: 900 }), { start: false, end: false })
})

test('B4 a pixel of rounding is not hidden content', () => {
  assert.deepEqual(scrollEdges({ scrollLeft: 0, clientWidth: 900, scrollWidth: 901 }), { start: false, end: false })
  assert.deepEqual(scrollEdges({ scrollLeft: 509.4, clientWidth: 390, scrollWidth: 900 }), { start: true, end: false })
  assert.deepEqual(scrollEdges({ scrollLeft: 1, clientWidth: 390, scrollWidth: 900 }), { start: false, end: true })
})

test('M13 a published block reads «Viernes 08:00–09:30», never «friday 08:00:00»', () => {
  assert.equal(publishedBlockWhen({ weekday: 'friday', start_time: '08:00:00', end_time: '09:30:00' }), 'Viernes 08:00–09:30')
  assert.equal(publishedBlockWhen({ weekday: 'wednesday', start_time: '18:15', end_time: '19:45' }), 'Miércoles 18:15–19:45')
  assert.equal(publishedBlockWhen({ weekday: 'saturday', start_time: '07:00:00', end_time: '08:30:00' }), 'Sábado 07:00–08:30')
  assert.equal(publishedBlockWhen({ weekday: 'someday', start_time: '07:00:00', end_time: '08:30:00' }), 'Someday 07:00–08:30')
})

test('M13 the block count agrees with its number', () => {
  assert.equal(blockCountLabel(0), '0 bloques')
  assert.equal(blockCountLabel(1), '1 bloque')
  assert.equal(blockCountLabel(61), '61 bloques')
})

test('M13 every catalog names its record in the singular for the dialog title', () => {
  const page = read('src/pages/AcademicManagementPage.tsx')
  for (const [resource, item] of [['programs', 'programa'], ['subjects', 'asignatura'], ['offerings', 'oferta académica'], ['groups', 'grupo'], ['classrooms', 'aula']]) {
    assert.match(page, new RegExp(`resource="${resource}" title="[^"]+" itemLabel="${item}"`), resource)
  }
  assert.doesNotMatch(page, /Agregar \$\{title/)
})
