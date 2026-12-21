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
