import { describe, expect, it } from 'vitest'
import { pageBreaks } from './reviewPdf'

describe('review PDF page breaks', () => {
  it('ends each page at the lowest blank row in its bottom quarter', () => {
    const blank = new Set([80, 90, 170])
    expect(pageBreaks(250, 100, y => blank.has(y))).toEqual([90, 170, 250])
  })
  it('cuts at full height when there is no gap near the bottom', () => {
    expect(pageBreaks(250, 100, y => y === 10)).toEqual([100, 200, 250])
  })
  it('keeps short content on one page', () => {
    expect(pageBreaks(60, 100, () => true)).toEqual([60])
  })
})
