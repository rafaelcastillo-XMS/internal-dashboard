import type { jsPDF as JsPDF } from 'jspdf'
import { clean, formatPeriod, addImageContained, imageToDataUrl } from './exportQuarterlySeoReport'
import { describeClicksTrend, describePositionTrend, getSiteSpeedLabel } from './quarterlyReportNarrative'
import { QuarterlyReportLayout, REPORT, type ReportFonts, type Letterhead } from './quarterlyReportDesign'
import { loadQuarterlyReportFonts } from './quarterlyReportFonts'
import { MAX_GBP_IMAGES } from './quarterlyReportConfig'
import letterheadHeaderUrl from '../assets/letterhead-header.png?url'
import letterheadFooterUrl from '../assets/letterhead-footer.png?url'
import letterheadLogoUrl from '../assets/letterhead-logo.png?url'

export interface QuarterlyReportTotals {
  clicks: string; impressions: string; ctr: string; position: string
  prevClicks: string; prevImpressions: string
  clicksDelta: number; impressionsDelta: number; positionDelta: number
  labels: string[]; series: number[]
}
export interface QuarterlyReportKeyword { term: string; clicks: number; position: number; prevPosition: number | null; isNew: boolean }
export interface QuarterlyReportPage { page: string; clicks: number; prevClicks: number; delta: number }
export interface QuarterlyReportDevice { device: string; clicks: number; pct: number }
export interface QuarterlyReportCountry { country: string; clicks: number; impressions: number }
export interface QuarterlyReportData {
  period: { startDate: string; endDate: string }
  domain: string
  totals: QuarterlyReportTotals
  keywords: { top: QuarterlyReportKeyword[]; newTerms: string[]; newCount: number }
  pages: { top: QuarterlyReportPage[]; gainers: QuarterlyReportPage[]; losers: QuarterlyReportPage[] }
  devices: QuarterlyReportDevice[]
  countries: QuarterlyReportCountry[]
  conversions: { current: number; previous: number; delta: number } | null
  users: { current: number; previous: number; delta: number } | null
}

/** Fixed SEO action page: template text plus the team's screenshots (data URLs). */
export interface ReportSection { title: string; text: string; images: string[]; group?: 'seasonal' | 'custom' }
interface ClientQuarterlyReportOptions {
  data: QuarterlyReportData
  clientName: string
  reportTitle?: string
  psiScore?: number | null
  clientLogoUrl?: string
  gbpImageUrl?: string
  gbpImageUrls?: string[]
  sections?: ReportSection[]
}
interface ReportAssets { clientLogo?: string; letterhead?: Letterhead; gbpImage?: string; gbpImages?: string[]; fonts?: ReportFonts }

function deltaColor(delta: number) { return delta >= 0 ? REPORT.teal : REPORT.muted }
/** Free date ranges are allowed; only a roughly three-month range is called quarterly. */
function reportLabel({ startDate, endDate }: { startDate: string; endDate: string }) {
  const days = Math.round((Date.parse(endDate) - Date.parse(startDate)) / 86400000) + 1
  return days >= 85 && days <= 95 ? 'SEO Quarterly Report' : 'SEO Report'
}
function deltaLabel(delta: number, unit = '%') { return `${delta > 0 ? '+' : ''}${delta}${unit} vs. previous period` }

function sectionPage(layout: QuarterlyReportLayout, section: ReportSection) {
  const { pdf } = layout
  let y = layout.page(section.title)
  if (section.text.trim()) y = layout.paragraph(section.text, y)
  const images = section.images.flatMap(source => {
    try {
      const { width, height, fileType } = pdf.getImageProperties(source)
      return width > 0 && height > 0 ? [{ source, fileType, ratio: height / width }] : []
    } catch {
      return []
    }
  })
  // One screenshot spans the page; more flow in a 2- or 3-column grid like the team's template.
  const gap = 6
  const columns = images.length === 1 ? 1 : images.length <= 4 ? 2 : 3
  const maxCellHeight = [150, 95, 72][columns - 1]
  const cellWidth = (REPORT.width - gap * (columns - 1)) / columns
  for (let i = 0; i < images.length; i += columns) {
    const row = images.slice(i, i + columns)
    const cellHeight = Math.min(maxCellHeight, Math.max(...row.map(image => cellWidth * image.ratio)))
    y = layout.ensure(y + 2, cellHeight)
    row.forEach((image, j) => {
      const width = Math.min(cellWidth, cellHeight / image.ratio)
      const height = width * image.ratio
      const x = REPORT.margin + j * (cellWidth + gap) + (cellWidth - width) / 2
      pdf.addImage(image.source, image.fileType, x, y, width, height)
      pdf.setDrawColor(...REPORT.line)
      pdf.setLineWidth(0.3)
      pdf.rect(x, y, width, height)
    })
    y += cellHeight + gap
  }
}

function cover(layout: QuarterlyReportLayout, options: ClientQuarterlyReportOptions, assets: ReportAssets) {
  const { pdf } = layout
  const center = REPORT.pageWidth / 2
  layout.chrome()
  layout.label(`${reportLabel(options.data.period)}  |  ${layout.period}`, REPORT.margin, 62, REPORT.muted)
  layout.title('Organic SEO\nReport', REPORT.margin, 84, REPORT.width, 40)

  pdf.setFillColor(...REPORT.pale)
  pdf.circle(center, 150, 27, 'F')
  if (!addImageContained(pdf, assets.clientLogo, center - 18, 132, 36, 36)) {
    const initials = options.clientName.split(/\s+/).map(word => word[0]).join('').slice(0, 3).toUpperCase()
    pdf.setFont(layout.sans, 'bold')
    pdf.setTextColor(...REPORT.brandBlue)
    pdf.setFontSize(25)
    pdf.text(clean(initials), center, 153, { align: 'center' })
  }

  let nameSize = 24
  const name = clean(options.clientName.toUpperCase())
  pdf.setFont(layout.sans, 'bold')
  while (nameSize > 10) {
    pdf.setFontSize(nameSize)
    if (pdf.splitTextToSize(name, REPORT.width).length <= 2) break
    nameSize -= 1
  }
  pdf.setTextColor(...REPORT.brandBlue)
  pdf.setLineHeightFactor(1.2)
  pdf.text(pdf.splitTextToSize(name, REPORT.width), center, 198, { align: 'center' })
  pdf.setFont(layout.sans, 'normal')
  pdf.setFontSize(10)
  pdf.setTextColor(...REPORT.muted)
  pdf.text(clean(options.data.domain), center, 222, { align: 'center', maxWidth: REPORT.width })
}

export function buildClientQuarterlyPdf(options: ClientQuarterlyReportOptions, PdfConstructor: typeof JsPDF, assets: ReportAssets = {}) {
  const { data, clientName, psiScore, sections: actionSections = [] } = options
  const period = formatPeriod(data.period.startDate, data.period.endDate)
  const pdf = new PdfConstructor({ orientation: 'portrait', unit: 'mm', format: 'letter', compress: true })
  const layout = new QuarterlyReportLayout(pdf, period, assets.fonts, assets.letterhead)
  layout.reportName = reportLabel(data.period)
  const t = data.totals
  const m = REPORT.margin
  cover(layout, options, assets)
  const fixedSections = actionSections.filter(section => !section.group)
  const seasonalSections = actionSections.filter(section => section.group === 'seasonal')
  const customSections = actionSections.filter(section => section.group === 'custom')

  let y = layout.page('Quarterly executive summary')
  y = layout.paragraph(`During ${period}, your website earned ${t.clicks} organic clicks from Google, ${describeClicksTrend(t.clicksDelta)} compared with the previous period (${t.prevClicks}).`, y, 12)
  y = layout.metrics([
    { label: 'Organic clicks', value: t.clicks, detail: deltaLabel(t.clicksDelta), color: deltaColor(t.clicksDelta) },
    { label: 'Search impressions', value: t.impressions, detail: deltaLabel(t.impressionsDelta), color: deltaColor(t.impressionsDelta) },
    { label: 'Average position', value: t.position, detail: t.positionDelta === 0 ? 'Stable position' : `${Math.abs(t.positionDelta)} positions ${t.positionDelta > 0 ? 'improved' : 'to recover'}`, color: deltaColor(t.positionDelta) },
  ], y + 6)
  y = layout.panel('The ranking perspective', `Your average search position ${describePositionTrend(t.positionDelta)}.${data.keywords.newCount > 0 ? ` ${data.keywords.newCount} new keywords began ranking during this period.` : ''}`, y)
  layout.panel('What to focus on', 'Use the keyword and page results that follow to identify content worth strengthening. Read changes alongside lead quality and business outcomes, rather than treating visibility alone as success.', y, true)

  y = layout.page('Google Business Profile')
  y = layout.paragraph('Your Google Business Profile helps customers find your business in Google Search and Maps, check opening hours, read reviews and choose how to get in touch.', y)
  const gbpImages = (assets.gbpImages ?? (assets.gbpImage ? [assets.gbpImage] : []))
    .slice(0, MAX_GBP_IMAGES).flatMap(source => {
      try {
        const dimensions = pdf.getImageProperties(source)
        return dimensions.width > 0 && dimensions.height > 0 ? [{ source, dimensions }] : []
      } catch {
        return []
      }
    })
  gbpImages.forEach(({ source, dimensions }, index) => {
    // Full-width evidence gets its own page so screenshots stay legible at print size.
    if (index > 0) {
      y = layout.page('Google Business Profile')
      y = layout.paragraph('A closer look at your local presence in Google Search and Maps.', y)
    }
    const imageY = y + 6
    const imageHeight = Math.min(163, REPORT.bottom - imageY - 17, 158 * dimensions.height / dimensions.width + 8)
    addImageContained(pdf, source, m + 4, imageY + 4, 158, imageHeight - 8)
    pdf.setDrawColor(...REPORT.line)
    pdf.setLineWidth(0.3)
    pdf.rect(m, imageY, REPORT.width, imageHeight)
    layout.text(`GOOGLE BUSINESS PROFILE / VISUAL ${index + 1} OF ${gbpImages.length}`, m, imageY + imageHeight + 8, 166, 7.5, REPORT.muted)
  })
  if (!gbpImages.length) layout.panel('Local performance', 'Google Business Profile metrics are not connected to this report yet. Local interactions, calls, views and posts will be included when the connection is available.', y + 6)


  for (const section of fixedSections) sectionPage(layout, section)
  for (const section of seasonalSections) sectionPage(layout, section)
  for (const section of customSections) sectionPage(layout, section)

  y = layout.page('Top keywords')
  y = layout.paragraph('The searches that brought the most organic clicks to your website. A lower position number means a higher placement in Google results.', y)
  if (data.keywords.top.length) {
    const keywords = data.keywords.top.slice(0, 10)
    y = layout.table(['SEARCH TERM', 'CLICKS', 'POSITION / CHANGE'], keywords.map(kw => {
      const change = kw.isNew ? 'NEW' : kw.prevPosition == null ? 'N/A' : kw.position < kw.prevPosition ? `+${(kw.prevPosition - kw.position).toFixed(1)}` : kw.position > kw.prevPosition ? `-${(kw.position - kw.prevPosition).toFixed(1)}` : 'Stable'
      return [kw.term, String(kw.clicks), `${kw.position.toFixed(1)} / ${change}`]
    }), [96, 24, 46], y + 3, keywords.map(kw => kw.isNew || (kw.prevPosition != null && kw.position < kw.prevPosition) ? REPORT.teal : REPORT.ink))
  } else y = layout.panel('Search term detail', 'No keyword-level results are available for this reporting period.', y)
  if (data.keywords.newTerms.length) {
    y = layout.ensure(y + 3, 25)
    y = layout.paragraph(`New keywords that started ranking (${data.keywords.newCount})`, y, 11)
    y = layout.paragraph(data.keywords.newTerms.join('  /  '), y, 9)
  }
  layout.paragraph('Positive change = improved ranking. NEW = newly present in the comparison data. N/A = no prior position available.', y, 8)

  y = layout.page('Performance by device')
  y = layout.paragraph('The devices people use to reach your website from Google search.', y)
  y = layout.label('DEVICE MIX', m, y + 3, REPORT.brandBlue) + 7
  if (!data.devices.length) y = layout.panel('Device detail', 'No device breakdown is available for this reporting period.', y)
  for (const device of data.devices) {
    y = layout.ensure(y, 24)
    layout.text(device.device.charAt(0) + device.device.slice(1).toLowerCase(), m, y, 72, 10, REPORT.ink, 'bold')
    pdf.setFont(layout.sans, 'normal')
    pdf.setFontSize(9)
    pdf.setTextColor(...REPORT.muted)
    pdf.text(clean(`${device.clicks} clicks / ${device.pct}%`), REPORT.right, y, { align: 'right' })
    pdf.setFillColor(...REPORT.line)
    pdf.rect(m, y + 4, REPORT.width, 3, 'F')
    pdf.setFillColor(...REPORT.brandBlue)
    pdf.rect(m, y + 4, REPORT.width * Math.max(0, Math.min(100, device.pct)) / 100, 3, 'F')
    y += 21
  }
  y += 4
  layout.paragraph('Use the device mix to decide which experience to prioritize when improving your website.', y, 9)

  y = layout.page('Site speed & experience')
  y = layout.paragraph('A faster, more stable mobile experience makes it easier for visitors to explore your website and take the next step. This page shows the latest available mobile performance measurement.', y, 12)
  if (typeof psiScore === 'number') {
    y = layout.performanceScore(psiScore, getSiteSpeedLabel(psiScore), y + 7)
    y = layout.label('PERFORMANCE SCALE', m, y, REPORT.brandBlue) + 8
    const zones = [{ label: '0-49 / Priority', color: REPORT.amber }, { label: '50-89 / Optimize', color: REPORT.brandBlue }, { label: '90-100 / Strong', color: REPORT.teal }]
    zones.forEach((zone, i) => {
      pdf.setFillColor(...zone.color)
      pdf.rect(m + i * 56, y, 54, 2, 'F')
      layout.text(zone.label, m + i * 56, y + 9, 54, 8, REPORT.muted)
    })
    layout.panel('How to interpret this score', 'This is a performance diagnostic, not a direct ranking score. Lab measurements can vary between runs; use repeated measurements to assess the effect of optimizations.', y + 18, true)
  } else layout.panel('Measurement availability', 'The mobile speed measurement is being refreshed. A score will appear when a measurement is available.', y + 6)

  pdf.addPage()
  layout.chrome()
  layout.label('THE NEXT CHAPTER', m, 66, REPORT.muted)
  layout.title('Thank you for\nyour partnership.', m, 90, REPORT.width, 38)
  layout.text('A clearer understanding today.\nA stronger direction for tomorrow.', m, 135, REPORT.width, 13)
  pdf.setDrawColor(...REPORT.line)
  pdf.line(m, 162, REPORT.right, 162)
  layout.text('Let\'s discuss your next steps.', m, 178, REPORT.width, 14, REPORT.brandBlue, 'bold')
  layout.text('Contact your team to review these findings\nand align the next priorities for your business.', m, 190, REPORT.width, 11)
  layout.text('Office: (772) 905-3005 / (813) 336-1406', m, 222, REPORT.width, 15, REPORT.brandBlue, 'bold')
  layout.text('XperienceAiMarketing.com', m, 233, REPORT.width, 11, REPORT.brandBlue)
  pdf.link(m, 228, 60, 7, { url: 'https://xperienceaimarketing.com' })
  pdf.setProperties({ title: `${clientName} - ${reportLabel(data.period)} - ${period}`, subject: 'SEO performance report', author: 'Xperience Ai Marketing' })
  return pdf
}

export async function buildClientQuarterlyReportBlob(options: ClientQuarterlyReportOptions) {
  const { jsPDF } = await import('jspdf')
  const imageUrls = (options.gbpImageUrls ?? (options.gbpImageUrl ? [options.gbpImageUrl] : [])).slice(0, MAX_GBP_IMAGES)
  const [clientLogo, header, footer, logo, gbpImages, fonts] = await Promise.all([
    imageToDataUrl(options.clientLogoUrl),
    imageToDataUrl(letterheadHeaderUrl),
    imageToDataUrl(letterheadFooterUrl),
    imageToDataUrl(letterheadLogoUrl),
    Promise.all(imageUrls.map(url => imageToDataUrl(url))),
    loadQuarterlyReportFonts(),
  ])
  return buildClientQuarterlyPdf(options, jsPDF, { clientLogo, letterhead: { header, footer, logo }, gbpImages: gbpImages.filter((image): image is string => !!image), fonts }).output('blob') as Blob
}
