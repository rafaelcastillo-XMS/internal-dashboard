import { describe, expect, it, vi } from 'vitest'
import {
  MAX_GBP_IMAGE_BYTES,
  getSelectableMonths,
  getMonthRangePeriod,
  getDefaultReportPeriod,
  validateReportPeriod,
  getComparisonPeriod,
  isSupportedGbpImage,
  validateGbpImageFile,
  prepareGbpImageSelection,
  createDefaultReportSections,
} from './quarterlyReportConfig'

describe('quarterly report configuration', () => {
  it('offers the last 12 months, oldest first, across a year boundary', () => {
    const months = getSelectableMonths('2026-01-15')
    expect(months).toHaveLength(12)
    expect(months[0]).toEqual({ value: '2025-02', label: 'February 2025' })
    expect(months[11]).toEqual({ value: '2026-01', label: 'January 2026' })
  })

  it('builds whole-month periods and never ends in the future', () => {
    expect(getMonthRangePeriod('2026-02', '2026-02', '2026-11-30')).toEqual({ startDate: '2026-02-01', endDate: '2026-02-28' })
    expect(getMonthRangePeriod('2025-11', '2026-01', '2026-11-30')).toEqual({ startDate: '2025-11-01', endDate: '2026-01-31' })
    expect(getMonthRangePeriod('2026-11', '2026-11', '2026-11-20')).toEqual({ startDate: '2026-11-01', endDate: '2026-11-20' })
  })

  it('defaults to the last three complete months', () => {
    expect(getDefaultReportPeriod('2026-11-30')).toEqual({ startDate: '2026-08-01', endDate: '2026-10-31' })
    expect(getDefaultReportPeriod('2026-02-01')).toEqual({ startDate: '2025-11-01', endDate: '2026-01-31' })
  })

  it('compares against the same-length period immediately before', () => {
    expect(getComparisonPeriod({ startDate: '2026-08-01', endDate: '2026-10-31' })).toEqual({ startDate: '2026-05-01', endDate: '2026-07-31' })
    expect(getComparisonPeriod({ startDate: '2026-03-01', endDate: '2026-03-31' })).toEqual({ startDate: '2026-01-29', endDate: '2026-02-28' })
  })

  it('rejects reversed, future, overlong or incomplete custom periods', () => {
    const today = '2026-11-30'
    expect(validateReportPeriod({ startDate: '2026-09-01', endDate: '2026-09-30' }, today)).toBeNull()
    expect(validateReportPeriod({ startDate: '2026-10-01', endDate: '2026-09-01' }, today)).toContain('before')
    expect(validateReportPeriod({ startDate: '2026-11-01', endDate: '2026-12-01' }, today)).toContain('future')
    expect(validateReportPeriod({ startDate: '2025-01-01', endDate: '2026-06-01' }, today)).toContain('12 months')
    expect(validateReportPeriod({ startDate: '', endDate: '2026-06-01' }, today)).toContain('Choose')
  })

  it('accepts only the supported local image formats', () => {
    expect(isSupportedGbpImage({ type: 'image/png' })).toBe(true)
    expect(isSupportedGbpImage({ type: 'image/jpeg' })).toBe(true)
    expect(isSupportedGbpImage({ type: 'image/webp' })).toBe(true)
    expect(isSupportedGbpImage({ type: 'image/gif' })).toBe(false)
  })

  it('checks the real image signature instead of trusting only the MIME type', async () => {
    const png = new Blob([
      new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]),
    ], { type: 'image/png' })
    const spoofedPng = new Blob(['not an image'], { type: 'image/png' })

    await expect(validateGbpImageFile(png)).resolves.toBeNull()
    await expect(validateGbpImageFile(spoofedPng)).resolves.toBe('The selected file does not contain a valid image.')
  })

  it('rejects empty and oversized images before decoding them', async () => {
    await expect(validateGbpImageFile(new Blob([], { type: 'image/jpeg' })))
      .resolves.toBe('The selected image is empty.')

    const oversized = {
      type: 'image/jpeg',
      size: MAX_GBP_IMAGE_BYTES + 1,
      slice: () => new Blob(),
    } as Blob
    await expect(validateGbpImageFile(oversized)).resolves.toBe('The image must be 10 MB or smaller.')
  })

  const files = ['views.png', 'calls.png', 'searches.png'].map(name => new File(['image'], name, { type: 'image/png' }))
  const existing = [{ id: 'existing', name: 'original.png', dataUrl: 'original-data' }]

  it('appends a batch of images in selection order and supports adding up to three', async () => {
    const prepare = vi.fn(async (file: File) => `prepared-${file.name}`)
    const result = await prepareGbpImageSelection(files.slice(0, 2), existing, undefined, prepare)
    expect(result.map(image => image.name)).toEqual(['original.png', 'views.png', 'calls.png'])
    expect(result.map(image => image.dataUrl)).toEqual(['original-data', 'prepared-views.png', 'prepared-calls.png'])
    expect(new Set(result.map(image => image.id)).size).toBe(3)
    expect(existing).toEqual([{ id: 'existing', name: 'original.png', dataUrl: 'original-data' }])
  })

  it('rejects excess images before preparing files or changing the selection', async () => {
    const prepare = vi.fn()
    await expect(prepareGbpImageSelection(files, existing, undefined, prepare)).rejects.toThrow('up to 3')
    expect(prepare).not.toHaveBeenCalled()
  })

  it('replaces only the targeted image while preserving its position and id', async () => {
    const selected = [...existing, { id: 'second', name: 'second.png', dataUrl: 'second-data' }, { id: 'third', name: 'third.png', dataUrl: 'third-data' }]
    const result = await prepareGbpImageSelection([files[0]], selected, 'second', async () => 'replacement-data')
    expect(result).toEqual([existing[0], { id: 'second', name: 'views.png', dataUrl: 'replacement-data' }, selected[2]])
    await expect(prepareGbpImageSelection(files, selected, 'second')).rejects.toThrow('one replacement')
  })

  it('preserves existing images if any file in a batch fails preparation', async () => {
    const prepare = vi.fn().mockResolvedValueOnce('first-prepared').mockRejectedValueOnce(new Error('Invalid image'))
    await expect(prepareGbpImageSelection(files.slice(0, 2), existing, undefined, prepare)).rejects.toThrow('Invalid image')
    expect(existing).toEqual([{ id: 'existing', name: 'original.png', dataUrl: 'original-data' }])
  })

  it('ignores a cancelled picker and rejects an unavailable replacement target', async () => {
    const prepare = vi.fn()
    await expect(prepareGbpImageSelection([], existing, undefined, prepare)).resolves.toBe(existing)
    await expect(prepareGbpImageSelection([files[0]], existing, 'missing', prepare)).rejects.toThrow('no longer available')
    expect(prepare).not.toHaveBeenCalled()
  })

  it('applies the section limit and label when one is given', async () => {
    const prepare = vi.fn(async (file: File) => `prepared-${file.name}`)
    const five = Array.from({ length: 5 }, (_, i) => ({ id: `s${i}`, name: `s${i}.png`, dataUrl: 'x' }))
    await expect(prepareGbpImageSelection([files[0]], five, undefined, prepare, 6, 'Google Posts images')).resolves.toHaveLength(6)
    await expect(prepareGbpImageSelection(files.slice(0, 2), five, undefined, prepare, 6, 'Google Posts images')).rejects.toThrow('up to 6 Google Posts images')
  })

  it('pre-selects seasonal audits by the middle month of the report period', () => {
    const selected = (startDate: string, endDate: string) => createDefaultReportSections({ startDate, endDate }).filter(s => s.seasonLabel && s.included).map(s => s.id)
    expect(selected('2025-11-03', '2026-01-31')).toEqual(['meta-tags', 'broken-links'])
    expect(selected('2026-05-01', '2026-07-30')).toEqual(['image-optimization', 'plagiarism'])
    // A report run late in November still mostly covers Aug–Oct.
    expect(selected('2026-08-27', '2026-11-25')).toEqual([])
    expect(selected('2026-02-01', '2026-04-30')).toEqual([])
    expect(createDefaultReportSections().filter(s => s.seasonLabel).every(s => !s.included)).toBe(true)
  })

  it('always includes the Health Score page, whatever the period', () => {
    for (const startDate of ['2026-02-01', '2026-08-01', '2025-11-01']) {
      const health = createDefaultReportSections({ startDate, endDate: startDate.replace(/-01$/, '-28') }).find(s => s.id === 'health-score')
      expect(health).toMatchObject({ included: true })
      expect(health?.seasonLabel).toBeUndefined()
    }
  })
})

