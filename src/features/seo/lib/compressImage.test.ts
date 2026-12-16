import { expect, it } from 'vitest'
import { compressImage, imageScale } from './compressImage'

it('only shrinks images above the pixel or side limit', () => {
  expect(imageScale(2880, 1800)).toBe(1)
  const tall = imageScale(2880, 12042)
  expect(2880 * tall * 12042 * tall).toBeLessThanOrEqual(20_000_001)
  expect(40_000 * imageScale(400, 40_000)).toBeLessThanOrEqual(16_383.01)
})

it('leaves PDFs untouched', async () => {
  const pdf = new File(['x'], 'report.pdf', { type: 'application/pdf' })
  expect(await compressImage(pdf)).toBe(pdf)
})
