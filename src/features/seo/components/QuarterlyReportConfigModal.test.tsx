import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { QuarterlyReportConfigModal } from './QuarterlyReportConfigModal'
import { createDefaultReportSections } from '../lib/quarterlyReportConfig'

const baseProps = {
  period: { startDate: '2026-07-01', endDate: '2026-10-31' },
  title: 'Q3 Client Report',
  images: [],
  sections: [],
  imageError: null,
  reportError: '',
  preparingTarget: null,
  generating: false,
  onTitleChange: () => undefined,
  onPeriodChange: () => undefined,
  onImageChange: () => undefined,
  onRemoveImage: () => undefined,
  onSectionChange: () => undefined,
  onAddSection: () => undefined,
  onRemoveSection: () => undefined,
  onClose: () => undefined,
  onGenerate: () => undefined,
  onSaveDraft: () => undefined,
}

/** Opening tag of the button whose label contains `label`. */
function buttonTag(html: string, label: string) {
  const end = html.indexOf(label)
  const start = html.lastIndexOf('<button', end)
  return html.slice(start, html.indexOf('>', start) + 1)
}

describe('QuarterlyReportConfigModal', () => {
  beforeAll(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-30T12:00:00Z')) })
  afterAll(() => { vi.useRealTimers() })

  it('renders the report name, month range picker, exact period, comparison and safe file restrictions', () => {
    const html = renderToStaticMarkup(<QuarterlyReportConfigModal {...baseProps} />)

    expect(html).toContain('Q3 Client Report')
    expect(html).toContain('By month')
    expect(html).toContain('Custom dates')
    expect(html).toContain('<option value="2026-07" selected="">July 2026</option>')
    expect(html).toContain('<option value="2026-10" selected="">October 2026</option>')
    expect(html).toContain('<option value="2025-12">December 2025</option>')
    expect(html).toContain('Jul 1, 2026')
    expect(html).toContain('Oct 31, 2026')
    expect(html).toContain('Compared with Feb 28, 2026 – Jun 30, 2026')
    expect(html).toContain('accept="image/png,image/jpeg,image/webp"')
    expect(html).toContain('up to 10 MB')
  })

  it('renders the prepared preview and replacement controls', () => {
    const html = renderToStaticMarkup(
      <QuarterlyReportConfigModal
        {...baseProps}
        images={[{ id: 'one', name: 'gbp-performance.png', dataUrl: 'data:image/png;base64,AAAA' }]}
      />,
    )

    expect(html).toContain('Google Business Profile preview')
    expect(html).toContain('gbp-performance.png')
    expect(html).toContain('Replace')
    expect(html).toContain('Remove Google Business Profile image')
    expect(html).toContain('Add more images')
    expect(html).toContain('multiple=""')
  })

  it('shows three independent previews and hides the add control at capacity', () => {
    const html = renderToStaticMarkup(<QuarterlyReportConfigModal {...baseProps} images={[
      { id: 'one', name: 'views.png', dataUrl: 'data:image/png;base64,AAAA' },
      { id: 'two', name: 'calls.png', dataUrl: 'data:image/png;base64,BBBB' },
      { id: 'three', name: 'searches.png', dataUrl: 'data:image/png;base64,CCCC' },
    ]} />)
    expect(html.match(/<img /g)).toHaveLength(3)
    expect(html.match(/aria-label="Replace Google Business Profile image /g)).toHaveLength(3)
    expect(html.match(/aria-label="Remove Google Business Profile image /g)).toHaveLength(3)
    expect(html).toContain('All 3 images are ready')
    expect(html).not.toContain('aria-label="Add Google Business Profile images"')
  })

  it('disables file selection and removal while images are being prepared', () => {
    const html = renderToStaticMarkup(<QuarterlyReportConfigModal {...baseProps} preparingTarget="gbp" images={[
      { id: 'one', name: 'views.png', dataUrl: 'data:image/png;base64,AAAA' },
    ]} />)
    expect(html).toMatch(/<input[^>]*type="file"[^>]*disabled=""/)
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*aria-label="Remove Google Business Profile image 1"/)
  })

  it('lists the SEO action sections with editable template text, hiding fields of excluded sections', () => {
    const sections = createDefaultReportSections()
    const html = renderToStaticMarkup(<QuarterlyReportConfigModal {...baseProps} sections={sections} imageError={{ target: 'posts', message: 'Posts upload failed' }} />)
    for (const section of sections) expect(html).toContain(section.title.replace('&', '&amp;'))
    expect(html).toContain('aria-label="Google Posts text"')
    expect(html).toContain('these posts help you reach more customers')
    expect(html).toContain('aria-label="Add Google Posts images"')
    // Content creation is opt-in, so its text and uploader stay hidden until checked.
    expect(html).not.toContain('aria-label="Content Creation text"')
    expect(html).toContain('Posts upload failed')
  })

  it('groups seasonal audits under Quarterly Focus with their season badge', () => {
    const sections = createDefaultReportSections({ startDate: '2025-11-03', endDate: '2026-01-31' })
    const html = renderToStaticMarkup(<QuarterlyReportConfigModal {...baseProps} sections={sections} />)
    expect(html.indexOf('Sitemap Updated and Submission')).toBeLessThan(html.indexOf('Quarterly Focus'))
    expect(html.indexOf('Quarterly Focus')).toBeLessThan(html.indexOf('Broken Links Review'))
    expect(html).toContain('Nov–Jan')
    expect(html).toContain('aria-label="Broken Links Review text"')
    expect(html).not.toContain('aria-label="Image Optimization text"')
  })

  it('explains an invalid period and blocks saving', () => {
    const html = renderToStaticMarkup(<QuarterlyReportConfigModal {...baseProps} period={{ startDate: '2026-10-01', endDate: '2026-09-01' }} />)
    expect(html).toContain('The start date must be before the end date.')
    expect(buttonTag(html, 'Save as draft')).toContain('disabled=""')
  })

  it('reopens a draft saved with custom dates in custom mode', () => {
    const html = renderToStaticMarkup(<QuarterlyReportConfigModal {...baseProps} period={{ startDate: '2026-07-29', endDate: '2026-10-27' }} />)
    expect(html).toContain('type="date"')
    expect(html).toContain('value="2026-07-29"')
  })

  it('edits highlights by title, keeps them out of the fixed lists and asks for a title and 2-4 photos', () => {
    const sections = [...createDefaultReportSections(), { id: 'c1', title: '', text: '', included: true, images: [], custom: true }]
    const html = renderToStaticMarkup(<QuarterlyReportConfigModal {...baseProps} sections={sections} />)
    expect(html).toContain('Highlights')
    expect(html).toContain('aria-label="Highlight title"')
    expect(html).toContain('Add a title to every highlight.')
    expect(html).toContain('Add highlight')
    // Untitled sections only block generation; the draft can still be saved.
    expect(buttonTag(html, 'Save as draft')).not.toContain('disabled=""')
    const titled = renderToStaticMarkup(<QuarterlyReportConfigModal {...baseProps} sections={[{ ...sections[sections.length - 1], title: 'Ribbon Cutting' }]} />)
    expect(titled).not.toContain('Add a title to every highlight.')
    expect(titled).toContain('Each highlight needs 2 to 4 photos.')
    expect(titled).toContain('aria-label="Remove highlight Ribbon Cutting"')
  })

  it('shows the preview pane and the last preview PDF', () => {
    const empty = renderToStaticMarkup(<QuarterlyReportConfigModal {...baseProps} onRefreshPreview={() => undefined} />)
    expect(empty).toContain('Preview report')
    expect(empty).toContain('No preview yet.')
    const built = renderToStaticMarkup(<QuarterlyReportConfigModal {...baseProps} previewUrl="blob:report" onRefreshPreview={() => undefined} />)
    expect(built).toContain('Refresh preview')
    expect(built).toContain('<iframe title="Report preview" src="blob:report"')
    const loading = renderToStaticMarkup(<QuarterlyReportConfigModal {...baseProps} previewStatus="Building the report pages…" onRefreshPreview={() => undefined} />)
    expect(loading).toContain('Building the report pages…')
  })
})
