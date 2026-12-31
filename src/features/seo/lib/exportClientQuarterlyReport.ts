import type { jsPDF as JsPDF } from 'jspdf'
import { clean, formatPeriod, addImageContained, imageToDataUrl } from './exportQuarterlySeoReport'
import { describeClicksTrend } from './quarterlyReportNarrative'
import { QuarterlyReportLayout, REPORT, type ReportFonts, type Letterhead } from './quarterlyReportDesign'
import { loadQuarterlyReportFonts } from './quarterlyReportFonts'
import { MAX_GBP_IMAGES } from './quarterlyReportConfig'
import letterheadHeaderUrl from '../assets/letterhead-header.png?url'
import letterheadFooterUrl from '../assets/letterhead-footer.png?url'
import letterheadLogoUrl from '../assets/letterhead-logo.png?url'

import coverPhotoUrl from '../assets/quarterly-cover.jpg?url'
import closingPhotoUrl from '../assets/quarterly-closing.jpg?url'

export interface QuarterlyReportTotals {
  clicks: string; impressions: string; ctr: string; position: string
  prevClicks: string; prevImpressions: string
  clicksDelta: number; impressionsDelta: number; positionDelta: number
  labels: string[]; series: number[]
}
export interface QuarterlyReportKeyword { term: string; clicks: number; position: number; prevPosition: number | null; isNew: boolean }
export interface QuarterlyReportDevice { device: string; clicks: number; pct: number }
export interface QuarterlyReportAnalytics {
  activeUsers: string; newUsers: string; engagementRate: string; pagesPerUser: string; engagementTime: string
  labels: string[]; series: number[]
  events: { name: string; count: number; users: number }[]
}
export interface QuarterlyReportData {
  period: { startDate: string; endDate: string }
  domain: string
  totals: QuarterlyReportTotals
  keywords: { top: QuarterlyReportKeyword[]; newTerms: string[]; newCount: number }
  devices: QuarterlyReportDevice[]
  /** GA4 active users and events; null when the client has no GA4 property or it failed. */
  analytics: QuarterlyReportAnalytics | null
  /** Page URLs from the site's public sitemap.xml; null when it could not be read. */
  sitemap: { url: string; total: number; urls: string[] } | null
}

/** Report page from the modal: text plus the team's screenshots (data URLs). `id` selects special layouts. */
export interface ReportSection { id?: string; title: string; text: string; images: string[]; group?: 'seasonal' | 'custom' }
interface ClientQuarterlyReportOptions {
  data: QuarterlyReportData
  clientName: string
  reportTitle?: string
  clientLogoUrl?: string
  gbpImageUrl?: string
  gbpImageUrls?: string[]
  sections?: ReportSection[]
}
interface ReportAssets { coverPhoto?: string; closingPhoto?: string; clientLogo?: string; letterhead?: Letterhead; gbpImage?: string; gbpImages?: string[]; fonts?: ReportFonts }

function deltaColor(delta: number) { return delta >= 0 ? REPORT.teal : REPORT.muted }
/** Free date ranges are allowed; only a roughly three-month range is called quarterly. */
function reportLabel({ startDate, endDate }: { startDate: string; endDate: string }) {
  const days = Math.round((Date.parse(endDate) - Date.parse(startDate)) / 86400000) + 1
  return days >= 85 && days <= 95 ? 'SEO Quarterly Report' : 'SEO Report'
}
function deltaLabel(delta: number, unit = '%') { return `${delta > 0 ? '+' : ''}${delta}${unit} vs. previous period` }

interface PlacedImage { source: string; fileType: string; ratio: number }

function readableImages(layout: QuarterlyReportLayout, sources: string[]): PlacedImage[] {
  return sources.flatMap(source => {
    try {
      const { width, height, fileType } = layout.pdf.getImageProperties(source)
      return width > 0 && height > 0 ? [{ source, fileType, ratio: height / width }] : []
    } catch {
      return []
    }
  })
}

function drawImage(layout: QuarterlyReportLayout, image: PlacedImage, x: number, y: number, width: number, height: number) {
  layout.pdf.addImage(image.source, image.fileType, x, y, width, height)
  layout.pdf.setDrawColor(...REPORT.line)
  layout.pdf.setLineWidth(0.3)
  layout.pdf.rect(x, y, width, height)
}

/**
 * Lays images out in the space left on the page: the largest grid (1-3 columns) that fits is
 * used, or the whole grid is shrunk to fit when that keeps it legible; otherwise rows flow
 * onto continuation pages. `columns` forces a grid (Google Posts uses 3 per row).
 */
function imageGrid(layout: QuarterlyReportLayout, images: PlacedImage[], y: number, columns?: number, captions?: string[]) {
  if (!images.length) return y
  const gap = 5
  const captionSpace = captions ? 6 : 0
  const pageSpace = REPORT.bottom - 57
  const plan = (cols: number) => {
    const width = (REPORT.width - gap * (cols - 1)) / cols
    const rows: number[] = []
    for (let i = 0; i < images.length; i += cols) rows.push(Math.min(pageSpace - captionSpace, Math.max(...images.slice(i, i + cols).map(image => width * image.ratio))) + captionSpace)
    const gaps = gap * (rows.length - 1)
    return { cols, width, rows, gaps, total: rows.reduce((sum, h) => sum + h, 0) + gaps }
  }
  const available = REPORT.bottom - y
  // Pick the grid whose images end up largest once shrunk to fit the page.
  // ponytail: below ~60% screenshots stop being legible, so rows flow onto more pages instead.
  const scored = (columns ? [columns] : [1, 2, 3].filter(cols => cols <= images.length))
    .map(plan).map(p => ({ ...p, scale: Math.min(1, (available - p.gaps - 0.5) / (p.total - p.gaps)) }))
  const legible = scored.filter(p => p.scale >= 0.6)
  const chosen = legible.length
    ? legible.reduce((best, p) => (p.width * p.scale > best.width * best.scale ? p : best))
    : { ...scored.reduce((best, p) => (p.total < best.total ? p : best)), scale: 1 }
  const { cols, width, rows, scale } = chosen
  rows.forEach((rowHeight, r) => {
    const height = rowHeight * scale
    y = layout.ensure(y, height)
    images.slice(r * cols, r * cols + cols).forEach((image, j) => {
      const maxHeight = height - captionSpace
      const w = Math.min(width * scale, maxHeight / image.ratio)
      const h = w * image.ratio
      const x = REPORT.margin + j * (width + gap) + (width - w) / 2
      if (captions?.[r * cols + j]) layout.label(captions[r * cols + j], x, y + 3, REPORT.brandBlue)
      drawImage(layout, image, x, y + captionSpace, w, h)
    })
    y += height + gap
  })
  return y
}

/** "Term: explanation" bullets, as in the team's Google Search Console / Analytics pages. */
function definitions(layout: QuarterlyReportLayout, items: [string, string][], y: number, size = 9.5) {
  const { pdf } = layout
  const lineHeight = size * 0.5292
  const indent = REPORT.margin + 4
  for (const [term, text] of items) {
    pdf.setFont(layout.sans, 'bold')
    pdf.setFontSize(size)
    const head = clean(`${term}: `)
    const headWidth = pdf.getTextWidth(head)
    pdf.setFont(layout.sans, 'normal')
    const body = clean(text)
    const first = (pdf.splitTextToSize(body, REPORT.width - 4 - headWidth) as string[])[0] ?? ''
    const rest = body.slice(first.length).trim()
    const lines: string[] = rest ? pdf.splitTextToSize(rest, REPORT.width - 4) : []
    y = layout.ensure(y, lineHeight * (1 + lines.length))
    pdf.setFillColor(...REPORT.brandBlue)
    pdf.circle(REPORT.margin + 1, y - 1.3, 0.7, 'F')
    layout.text(head, indent, y, headWidth + 2, size, REPORT.ink, 'bold')
    layout.text(first, indent + headWidth, y, REPORT.width, size)
    lines.forEach((line, i) => layout.text(line, indent, y + lineHeight * (i + 1), REPORT.width - 4, size))
    y += lineHeight * (1 + lines.length) + 1.8
  }
  return y + 3
}

function sectionPage(layout: QuarterlyReportLayout, section: ReportSection) {
  let y = layout.page(section.title)
  if (section.text.trim()) y = layout.paragraph(section.text, y)
  const images = readableImages(layout, section.images)
  if (section.id === 'posts') return imageGrid(layout, images, y + 2, 3)
  if (section.id === 'site-speed') return imageGrid(layout, images, y + 2, 2, ['Mobile', 'Desktop'])
  return imageGrid(layout, images, y + 2)
}

/** Sitemap: every screenshot gets a full page so the details stay legible. */
function sitemapPages(layout: QuarterlyReportLayout, section: ReportSection) {
  const images = readableImages(layout, section.images)
  let y = layout.page(section.title)
  if (section.text.trim()) y = layout.paragraph(section.text, y)
  images.forEach((image, index) => {
    if (index > 0) y = layout.page(section.title)
    const width = Math.min(REPORT.width, (REPORT.bottom - y - 2) / image.ratio)
    drawImage(layout, image, REPORT.margin + (REPORT.width - width) / 2, y + 2, width, width * image.ratio)
  })
}

const EVENT_DESCRIPTIONS: Record<string, string> = {
  page_view: 'How many times pages on the site were viewed.',
  user_engagement: 'Moments when visitors actively interacted with the site, such as time spent on a page.',
  session_start: 'How many times a visitor began a new session on the website.',
  first_visit: 'Visits from people accessing the site for the first time.',
  scroll: 'How often visitors scrolled through most of a page.',
  click: 'Clicks on links that lead visitors to other websites.',
  file_download: 'How many times files were downloaded from the site.',
  form_start: 'Visitors who started filling in a form.',
  form_submit: 'Forms submitted on the website.',
  view_search_results: 'Searches made with the search box of the website.',
  video_start: 'Videos that visitors started playing.',
  video_progress: 'Videos watched past a progress milestone.',
  video_complete: 'Videos watched to the end.',
}

function analyticsPages(layout: QuarterlyReportLayout, analytics: QuarterlyReportAnalytics, period: string) {
  let y = layout.page('Google Analytics: Active Users')
  y = layout.paragraph(`How many people visited and engaged with your website during ${period}, according to Google Analytics.`, y)
  y = layout.metrics([
    { label: 'Active users', value: analytics.activeUsers },
    { label: 'New users', value: analytics.newUsers },
    { label: 'Engagement rate', value: analytics.engagementRate },
    { label: 'Engagement time', value: analytics.engagementTime, detail: 'Average, min:sec' },
  ], y + 2)
  y = layout.chart(analytics.series, analytics.labels, y - 3, 'ACTIVE USERS / REPORTING PERIOD', true)
  definitions(layout, [
    ['Active users', 'People who interacted with the site during the period.'],
    ['New users', 'People who visited the site for the first time.'],
    ['Engagement rate', 'Share of visits that lasted, viewed 2+ pages or included an action.'],
    ['Pages per user', `On average, each visitor viewed ${analytics.pagesPerUser} pages.`],
    ['Engagement time', 'Average time visitors spent actively using the site.'],
  ], y, 9)

  if (!analytics.events.length) return
  y = layout.page('Google Analytics: Top Events')
  y = layout.paragraph('Events are the actions visitors take on your website. These were the most frequent during the period.', y)
  y = layout.table(['EVENT', 'EVENT COUNT', 'USERS'], analytics.events.map(event => [event.name, event.count.toLocaleString('en-US'), event.users.toLocaleString('en-US')]), [86, 40, 40], y + 2)
  definitions(layout, analytics.events.filter(event => EVENT_DESCRIPTIONS[event.name]).map(event => [event.name, EVENT_DESCRIPTIONS[event.name]]), y + 2)
}

/** Closing summary with Search Console results, as in the team's template. */
function searchConsolePage(layout: QuarterlyReportLayout, data: QuarterlyReportData, period: string) {
  const t = data.totals
  let y = layout.page('Google Search Console')
  y = layout.paragraph(`During ${period}, your website earned ${t.clicks} organic clicks from Google, ${describeClicksTrend(t.clicksDelta)} compared with the previous period (${t.prevClicks}).`, y)
  y = layout.metrics([
    { label: 'Total clicks', value: t.clicks, detail: deltaLabel(t.clicksDelta), color: deltaColor(t.clicksDelta) },
    { label: 'Total impressions', value: t.impressions, detail: deltaLabel(t.impressionsDelta), color: deltaColor(t.impressionsDelta) },
    { label: 'Average CTR', value: t.ctr },
    { label: 'Average position', value: t.position, detail: t.positionDelta === 0 ? 'Stable' : `${Math.abs(t.positionDelta)} ${t.positionDelta > 0 ? 'improved' : 'to recover'}`, color: deltaColor(t.positionDelta) },
  ], y + 2)
  y = layout.chart(t.series, t.labels, y - 3, 'ORGANIC CLICKS / REPORTING PERIOD', true)
  definitions(layout, [
    ['Total clicks', 'Times people clicked through to your website from Google search.'],
    ['Total impressions', 'Times your website appeared in Google search results.'],
    ['Average CTR', 'Share of impressions that became a click (clicks / impressions x 100).'],
    ['Average position', 'Average placement in results; a lower number means a higher placement.'],
  ], y, 9)
}

function photoPage(layout: QuarterlyReportLayout, photo?: string) {
  const { pdf } = layout
  pdf.setFillColor(...REPORT.brandBlue)
  pdf.rect(0, 0, REPORT.pageWidth, REPORT.pageHeight, 'F')
  if (photo) pdf.addImage(photo, 'JPEG', 0, 0, REPORT.pageWidth, REPORT.pageHeight)
  pdf.setTextColor(...REPORT.white)
  pdf.setFont(layout.sans, 'bold')
}

function cover(layout: QuarterlyReportLayout, options: ClientQuarterlyReportOptions, assets: ReportAssets) {
  const { pdf } = layout
  const center = REPORT.pageWidth / 2
  photoPage(layout, assets.coverPhoto)
  pdf.setFontSize(13)
  pdf.text(layout.period.replace(' to ', ' - ').toUpperCase(), REPORT.right, 24, { align: 'right' })
  pdf.setFontSize(46)
  pdf.text('ORGANIC SEO', center, 82, { align: 'center' })
  pdf.setFontSize(28)
  pdf.text('REPORT', center, 96, { align: 'center' })

  pdf.setFillColor(...REPORT.white)
  pdf.circle(center, 140, 23, 'F')
  if (!addImageContained(pdf, assets.clientLogo, center - 16, 124, 32, 32)) {
    const initials = options.clientName.split(/\s+/).filter(Boolean).map(word => word[0]).join('').slice(0, 2).toUpperCase()
    pdf.setTextColor(...REPORT.brandBlue)
    pdf.setFontSize(25)
    pdf.text(clean(initials), center, 143, { align: 'center' })
  }

  let nameSize = 24
  const name = clean(options.clientName.toUpperCase())
  pdf.setFont(layout.sans, 'bold')
  while (nameSize > 10) {
    pdf.setFontSize(nameSize)
    if (pdf.splitTextToSize(name, REPORT.width).length <= 2) break
    nameSize -= 1
  }
  pdf.setTextColor(...REPORT.white)
  pdf.setLineHeightFactor(1.2)
  pdf.text(pdf.splitTextToSize(name, REPORT.width), center, 192, { align: 'center' })
  addImageContained(pdf, assets.letterhead?.logo, center - 37, 242, 74, 24)
}

function closingPage(layout: QuarterlyReportLayout, assets: ReportAssets) {
  const { pdf } = layout
  const center = REPORT.pageWidth / 2
  const centered = { align: 'center' } as const
  pdf.addPage()
  photoPage(layout, assets.closingPhoto)
  addImageContained(pdf, assets.letterhead?.logo, center - 34, 12, 68, 22)
  pdf.setFontSize(41)
  pdf.setLineHeightFactor(1.12)
  pdf.text(['THANK YOU FOR', 'YOUR BUSINESS!'], center, 122, centered)
  pdf.setFont(layout.sans, 'normal')
  pdf.setFontSize(18)
  pdf.text('We appreciate it very much.', center, 156, centered)
  pdf.text(['If you have any questions or need any', 'additional information, please contact us at', 'your earliest convenience.'], center, 199, centered)
  pdf.setFont(layout.sans, 'bold')
  pdf.setFontSize(20)
  pdf.text('(772) 905-3005 / (813) 336-1406', center, 239, centered)
  pdf.setFont(layout.sans, 'normal')
  pdf.setFontSize(15)
  const website = 'www.xperienceaimarketing.com'
  pdf.textWithLink(website, center, 256, { ...centered, url: 'https://xperienceaimarketing.com' })
}

export function buildClientQuarterlyPdf(options: ClientQuarterlyReportOptions, PdfConstructor: typeof JsPDF, assets: ReportAssets = {}) {
  const { data, sections: reportSections = [] } = options
  const period = formatPeriod(data.period.startDate, data.period.endDate)
  const pdf = new PdfConstructor({ orientation: 'portrait', unit: 'mm', format: 'letter', compress: true })
  const layout = new QuarterlyReportLayout(pdf, period, assets.fonts, assets.letterhead)
  layout.reportName = reportLabel(data.period)
  const m = REPORT.margin
  cover(layout, options, assets)

  let y = layout.page('Google Business Profile')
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


  // SEO actions, then seasonal audits, then highlights.
  const ordered = [...reportSections.filter(section => !section.group), ...reportSections.filter(section => section.group === 'seasonal'), ...reportSections.filter(section => section.group === 'custom')]
  for (const section of ordered) {
    if (section.id !== 'sitemap') { sectionPage(layout, section); continue }
    sitemapPages(layout, section)
  }

  if (data.analytics) analyticsPages(layout, data.analytics, period)

  y = layout.page('Top keywords')
  y = layout.paragraph('The searches that brought the most organic clicks to your website. A positive change means a higher ranking. NEW marks a newly ranking term, and N/A means no previous position is available.', y)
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
  searchConsolePage(layout, data, period)
  closingPage(layout, assets)
  pdf.setProperties({ title: `${options.clientName} - ${reportLabel(data.period)} - ${period}`, subject: 'SEO performance report', author: 'Xperience Ai Marketing' })
  return pdf
}

export async function buildClientQuarterlyReportBlob(options: ClientQuarterlyReportOptions) {
  const { jsPDF } = await import('jspdf')
  const imageUrls = (options.gbpImageUrls ?? (options.gbpImageUrl ? [options.gbpImageUrl] : [])).slice(0, MAX_GBP_IMAGES)
  const [clientLogo, header, footer, logo, coverPhoto, closingPhoto, gbpImages, fonts] = await Promise.all([
    imageToDataUrl(options.clientLogoUrl),
    imageToDataUrl(letterheadHeaderUrl),
    imageToDataUrl(letterheadFooterUrl),
    imageToDataUrl(letterheadLogoUrl),
    imageToDataUrl(coverPhotoUrl),
    imageToDataUrl(closingPhotoUrl),
    Promise.all(imageUrls.map(url => imageToDataUrl(url))),
    loadQuarterlyReportFonts(),
  ])
  return buildClientQuarterlyPdf(options, jsPDF, { clientLogo, coverPhoto, closingPhoto, letterhead: { header, footer, logo }, gbpImages: gbpImages.filter((image): image is string => !!image), fonts }).output('blob') as Blob
}
