import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { jsPDF } from 'jspdf'
import { buildClientQuarterlyPdf, type QuarterlyReportData } from './exportClientQuarterlyReport'
import { QuarterlyReportLayout, REPORT } from './quarterlyReportDesign'

const ONE_PIXEL_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='

const DATA: QuarterlyReportData = {
  period: { startDate: '2026-07-29', endDate: '2026-10-27' },
  domain: 'example.com',
  totals: {
    clicks: '100', impressions: '1K', ctr: '10%', position: '8',
    prevClicks: '80', prevImpressions: '900', clicksDelta: 25, impressionsDelta: 11, positionDelta: 1,
    labels: ['Aug', 'Sep', 'Oct'], series: [20, 30, 50],
  },
  keywords: { top: [], newTerms: [], newCount: 0 },
  pages: { top: [], gainers: [], losers: [] },
  devices: [],
  countries: [],
  conversions: null,
  users: null,
}

describe('client quarterly report PDF', () => {
  it('embeds the optional GBP image without changing the report flow', () => {
    const withoutImage = buildClientQuarterlyPdf({ data: DATA, clientName: 'Example' }, jsPDF)
    const withImage = buildClientQuarterlyPdf(
      { data: DATA, clientName: 'Example' },
      jsPDF,
      { gbpImage: ONE_PIXEL_PNG },
    )

    expect(withImage.getNumberOfPages()).toBe(withoutImage.getNumberOfPages())
    expect(withImage.output('arraybuffer').byteLength).toBeGreaterThan(withoutImage.output('arraybuffer').byteLength)
  })

  it('embeds the local typefaces and keeps the original figures and conditional conversions', () => {
    const font = (name: string) => readFileSync(new URL(`../assets/fonts/${name}`, import.meta.url)).toString('base64')
    class InspectedPdf extends jsPDF {
      constructor() {
        super({ unit: 'mm', format: 'letter' })
        vi.spyOn(this as jsPDF, 'text')
      }
    }
    const pdf = buildClientQuarterlyPdf({ data: { ...DATA, conversions: { current: 7, previous: 5, delta: 40 } }, clientName: 'Example' }, InspectedPdf, {
      fonts: { regular: font('Lato-Regular.ttf'), bold: font('Lato-Bold.ttf'), display: font('DMSerifDisplay-Regular.ttf') },
    })
    const content = vi.mocked(pdf.text).mock.calls.map(call => call[0]).flat().join(' ')
    expect(content).toContain('100 organic clicks')
    expect(content).toContain('Conversions generated from SEO')
    expect(content).toContain('40% vs. previous period')
    expect(pdf.getFontList()).toMatchObject({ ReportSans: ['normal', 'bold'], ReportDisplay: ['normal'] })
    expect(pdf.getNumberOfPages()).toBe(12)
    expect(pdf.output('arraybuffer').byteLength).toBeGreaterThan(20000)
  })

  it('follows the official section order, drops the technical status page and uses current brand details', () => {
    class InspectedPdf extends jsPDF {
      constructor() {
        super({ unit: 'mm', format: 'letter' })
        vi.spyOn(this as jsPDF, 'text')
      }
    }
    const pdf = buildClientQuarterlyPdf({ data: { ...DATA, conversions: { current: 7, previous: 5, delta: 40 } }, clientName: 'Example' }, InspectedPdf)
    const content = vi.mocked(pdf.text).mock.calls.map(call => call[0]).flat().join(' ')
    const order = ['Google Business Profile', 'Conversions generated from SEO', 'Organic traffic', 'Top keywords', 'Thank you for'].map(title => content.indexOf(title))
    expect(order.every(index => index >= 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    expect(content).not.toContain('Technical site status')
    expect(content).not.toMatch(/Xperience Marketing Solutions|xperiencemarketingsolutions|SEARCH INTELLIGENCE|info@xperienceusa/i)
    expect(content).toContain('Xperience Ai Marketing')
    expect(content).toContain('(813) 336-1406')
    expect(pdf.internal.pageSize.getWidth()).toBeCloseTo(215.9, 0)
  })

  it('shows declines in neutral grey rather than warning colours', () => {
    const pdf = new jsPDF({ unit: 'mm', format: 'letter' })
    const fill = vi.spyOn(pdf, 'setFillColor')
    const text = vi.spyOn(pdf, 'setTextColor')
    class Reused extends jsPDF { constructor() { super(); return pdf } }
    const declining: QuarterlyReportData = {
      ...DATA,
      totals: { ...DATA.totals, clicksDelta: -12, impressionsDelta: -4, positionDelta: -1.5 },
      conversions: { current: 4, previous: 5, delta: -20 },
      pages: { top: [], gainers: [], losers: [{ page: '/old', clicks: 1, prevClicks: 9, delta: -8 }] },
    }
    buildClientQuarterlyPdf({ data: declining, clientName: 'Example' }, Reused)
    const usedAmber = [...fill.mock.calls, ...text.mock.calls].some(([r, g, b]) => r === REPORT.amber[0] && g === REPORT.amber[1] && b === REPORT.amber[2])
    expect(usedAmber).toBe(false)
  })

  it('adds SEO action pages after Google Business Profile, with their text and evidence', () => {
    class InspectedPdf extends jsPDF {
      constructor() {
        super({ unit: 'mm', format: 'letter' })
        vi.spyOn(this as jsPDF, 'text')
        vi.spyOn(this as jsPDF, 'addImage')
      }
    }
    const options = { data: DATA, clientName: 'Example' }
    const baseline = buildClientQuarterlyPdf(options, jsPDF)
    const pdf = buildClientQuarterlyPdf({ ...options, sections: [
      { title: 'Google Posts', text: 'POSTS-TEXT', images: [ONE_PIXEL_PNG, ONE_PIXEL_PNG, 'invalid'] },
      { title: 'Sitemap Updated and Submission', text: 'SITEMAP-TEXT', images: [] },
    ] }, InspectedPdf)
    const content = vi.mocked(pdf.text).mock.calls.map(call => call[0]).flat().join(' ')
    expect(pdf.getNumberOfPages()).toBe(baseline.getNumberOfPages() + 2)
    expect(content.indexOf('Google Business Profile')).toBeLessThan(content.indexOf('POSTS-TEXT'))
    expect(content.indexOf('POSTS-TEXT')).toBeLessThan(content.indexOf('SITEMAP-TEXT'))
    expect(content.indexOf('SITEMAP-TEXT')).toBeLessThan(content.indexOf('Organic traffic'))
    expect(content).toContain('03 / SEO ACTIONS')
    expect(vi.mocked(pdf.addImage).mock.calls.filter(call => (call[0] as unknown) === ONE_PIXEL_PNG)).toHaveLength(2)
  })

  it('places seasonal audits, then custom sections, in their own groups after the SEO actions', () => {
    class InspectedPdf extends jsPDF {
      constructor() {
        super({ unit: 'mm', format: 'letter' })
        vi.spyOn(this as jsPDF, 'text')
      }
    }
    const pdf = buildClientQuarterlyPdf({ data: DATA, clientName: 'Example', sections: [
      { title: 'Broken Links Review', text: 'BROKEN-TEXT', images: [], group: 'seasonal' },
      { title: 'Ribbon Cutting Event', text: 'CUSTOM-TEXT', images: [], group: 'custom' },
      { title: 'Google Posts', text: 'POSTS-TEXT', images: [] },
    ] }, InspectedPdf)
    const content = vi.mocked(pdf.text).mock.calls.map(call => call[0]).flat().join(' ')
    expect(content).toContain('03 / SEO ACTIONS')
    expect(content).toContain('04 / QUARTERLY FOCUS')
    expect(content.indexOf('POSTS-TEXT')).toBeLessThan(content.indexOf('BROKEN-TEXT'))
    expect(content.indexOf('BROKEN-TEXT')).toBeLessThan(content.indexOf('CUSTOM-TEXT'))
    expect(content.indexOf('CUSTOM-TEXT')).toBeLessThan(content.indexOf('Organic traffic'))
    expect(content).toContain('05 / ADDITIONAL WORK')
  })

  it('calls only a roughly three-month report quarterly', () => {
    class InspectedPdf extends jsPDF {
      constructor() {
        super({ unit: 'mm', format: 'letter' })
        vi.spyOn(this as jsPDF, 'text')
      }
    }
    const cover = (startDate: string, endDate: string) => {
      const pdf = buildClientQuarterlyPdf({ data: { ...DATA, period: { startDate, endDate } }, clientName: 'Example' }, InspectedPdf)
      return vi.mocked(pdf.text).mock.calls.map(call => call[0]).flat().join(' ')
    }
    expect(cover('2026-08-01', '2026-10-31')).toContain('SEO QUARTERLY REPORT')
    const monthly = cover('2026-10-01', '2026-10-31')
    expect(monthly).toContain('SEO REPORT')
    expect(monthly).not.toContain('QUARTERLY')
    expect(monthly).not.toMatch(/previous quarter/i)
  })

  it('paginates long table content without dropping text or drawing over the footer', () => {
    const pdf = new jsPDF({ unit: 'mm', format: 'letter' })
    const layout = new QuarterlyReportLayout(pdf, 'May 2026 to July 2026', 'Example')
    const text = vi.spyOn(pdf, 'text')
    const y = layout.page('Top keywords', '03 / CONTENT & AUDIENCE')
    const longTerm = `${'long search phrase '.repeat(300)}FINAL-KEYWORD`
    const end = layout.table(['SEARCH TERM', 'CLICKS'], [[longTerm, '12'], ['LAST-ROW', '5']], [131, 35], y)
    expect(pdf.getNumberOfPages()).toBeGreaterThan(2)
    expect(end).toBeLessThanOrEqual(REPORT.bottom + 10)
    const content = text.mock.calls.map(call => call[0]).flat().join(' ')
    expect(content).toContain('FINAL-KEYWORD')
    expect(content).toContain('LAST-ROW')
    expect(content.match(/SEARCH TERM/g)?.length).toBeGreaterThan(1)
    for (const call of text.mock.calls) {
      const lines = Array.isArray(call[0]) ? call[0].length : 1
      expect(Number(call[2]) + (lines - 1) * 4.7628).toBeLessThan(253)
    }
  })

  it('renders a useful local-presence state when a supplied image cannot be decoded', () => {
    const pdf = buildClientQuarterlyPdf({ data: DATA, clientName: 'Example' }, jsPDF, { gbpImage: 'data:image/png;base64,invalid' })
    expect(pdf.getNumberOfPages()).toBe(11)
    expect(pdf.output('arraybuffer').byteLength).toBeGreaterThan(1000)
  })

  it('places up to three GBP images on separate pages and caps larger input arrays', () => {
    const options = { data: DATA, clientName: 'Example' }
    const baseline = buildClientQuarterlyPdf(options, jsPDF)
    const three = buildClientQuarterlyPdf(options, jsPDF, { gbpImages: [ONE_PIXEL_PNG, ONE_PIXEL_PNG, ONE_PIXEL_PNG] })
    const four = buildClientQuarterlyPdf(options, jsPDF, { gbpImages: [ONE_PIXEL_PNG, ONE_PIXEL_PNG, ONE_PIXEL_PNG, ONE_PIXEL_PNG] })
    expect(three.getNumberOfPages()).toBe(baseline.getNumberOfPages() + 2)
    expect(four.getNumberOfPages()).toBe(three.getNumberOfPages())
    expect(three.output('arraybuffer').byteLength).toBeGreaterThan(baseline.output('arraybuffer').byteLength)
  })

  it('skips unreadable images without losing valid evidence or adding blank pages', () => {
    const options = { data: DATA, clientName: 'Example' }
    const mixed = buildClientQuarterlyPdf(options, jsPDF, { gbpImages: ['invalid', ONE_PIXEL_PNG, ONE_PIXEL_PNG] })
    const valid = buildClientQuarterlyPdf(options, jsPDF, { gbpImages: [ONE_PIXEL_PNG, ONE_PIXEL_PNG] })
    expect(mixed.getNumberOfPages()).toBe(valid.getNumberOfPages())
  })
})
