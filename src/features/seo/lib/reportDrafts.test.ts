import { describe, expect, it } from 'vitest'
import { fromSavedConfig, reportPaths, toSavedConfig } from './reportDrafts'
import { createCustomSection } from './quarterlyReportConfig'

const period = { startDate: '2026-08-01', endDate: '2026-10-31' }

describe('report drafts', () => {
  it('round-trips inputs without storing image data and lists every referenced file', async () => {
    const section = { ...createCustomSection(), title: 'Ribbon Cutting', images: [{ id: 's1', name: 'a.jpg', dataUrl: 'data:a', path: 'c/images/a.jpg' }] }
    const config = toSavedConfig({ period, gbpImages: [{ id: 'g1', name: 'g.png', dataUrl: 'data:g', path: 'c/images/g.png' }], sections: [section] })

    expect(JSON.stringify(config)).not.toContain('data:')
    expect(reportPaths('c/1.pdf', config)).toEqual(['c/1.pdf', 'c/images/g.png', 'c/images/a.jpg'])

    const inputs = await fromSavedConfig(config, period, async path => `loaded:${path}`)
    expect(inputs.gbpImages[0].dataUrl).toBe('loaded:c/images/g.png')
    // Template pages added since the draft was saved come back too, before the highlights.
    expect(inputs.sections.map(section => section.id)).toContain('site-speed')
    expect(inputs.sections[inputs.sections.length - 1].custom).toBe(true)
    expect(inputs.sections.find(section => section.custom)).toMatchObject({ title: 'Ribbon Cutting', custom: true, images: [{ id: 's1', dataUrl: 'loaded:c/images/a.jpg' }] })
  })

  it('restores a seasonal health score as a permanent section with its saved evidence', async () => {
    const section = { id: 'health-score', title: 'Website Health Score', text: 'Saved audit', included: false, seasonLabel: 'Nov–Jan',
      images: [{ id: 'score', name: 'score.png', path: 'images/score.png' }] }
    const inputs = await fromSavedConfig({ version: 1, period, gbpImages: [], sections: [section] }, period, async () => 'saved image')
    expect(inputs.sections.filter(item => item.id === section.id)).toEqual([
      { ...section, included: true, seasonLabel: undefined, images: [{ ...section.images[0], dataUrl: 'saved image' }] },
    ])
  })

  it('refuses to save images that were not uploaded', () => {
    expect(() => toSavedConfig({ period, gbpImages: [{ id: 'g1', name: 'g.png', dataUrl: 'data:g' }], sections: [] })).toThrow('g.png')
  })

  it('opens legacy reports with their dates and default sections', async () => {
    const inputs = await fromSavedConfig(null, period, async () => '')
    expect(inputs.period).toEqual(period)
    expect(inputs.sections.length).toBeGreaterThan(0)
    expect(reportPaths(null, null)).toEqual([])
  })
})
