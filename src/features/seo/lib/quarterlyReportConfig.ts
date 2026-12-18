export interface QuarterlyReportPeriod {
  startDate: string
  endDate: string
}

const MAX_PERIOD_DAYS = 366
export const SELECTABLE_MONTHS = 12

const isoDay = (date: Date) => date.toISOString().slice(0, 10)
const monthStart = (month: string) => new Date(`${month}-01T00:00:00Z`)

/** Last 12 calendar months (oldest first) as 'YYYY-MM', including the current, partial month. */
export function getSelectableMonths(today = isoDay(new Date()), locale = 'en-US') {
  const current = monthStart(today.slice(0, 7))
  const formatter = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' })
  return Array.from({ length: SELECTABLE_MONTHS }, (_, i) => {
    const date = new Date(Date.UTC(current.getUTCFullYear(), current.getUTCMonth() - (SELECTABLE_MONTHS - 1 - i), 1))
    return { value: isoDay(date).slice(0, 7), label: formatter.format(date) }
  })
}

/** Whole months from `from` to `to`; a current month ends today rather than in the future. */
export function getMonthRangePeriod(from: string, to: string, today = isoDay(new Date())): QuarterlyReportPeriod {
  const end = monthStart(to)
  const lastDay = isoDay(new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0)))
  return { startDate: `${from}-01`, endDate: lastDay < today ? lastDay : today }
}

/** The last three complete months, matching how quarterly reports are delivered. */
export function getDefaultReportPeriod(today = isoDay(new Date())): QuarterlyReportPeriod {
  const months = getSelectableMonths(today)
  return getMonthRangePeriod(months[SELECTABLE_MONTHS - 4].value, months[SELECTABLE_MONTHS - 2].value, today)
}

export function validateReportPeriod({ startDate, endDate }: QuarterlyReportPeriod, today = isoDay(new Date())) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) return 'Choose a start and end date.'
  if (startDate > endDate) return 'The start date must be before the end date.'
  if (endDate > today) return 'The end date cannot be in the future.'
  if ((Date.parse(endDate) - Date.parse(startDate)) / 86400000 + 1 > MAX_PERIOD_DAYS) return 'Choose a period of 12 months or less.'
  return null
}

/** Same-length period immediately before, mirroring server/quarterlyReport.js. */
export function getComparisonPeriod({ startDate, endDate }: QuarterlyReportPeriod): QuarterlyReportPeriod {
  const days = Math.round((Date.parse(endDate) - Date.parse(startDate)) / 86400000) + 1
  const prevEnd = Date.parse(startDate) - 86400000
  return { startDate: isoDay(new Date(prevEnd - (days - 1) * 86400000)), endDate: isoDay(new Date(prevEnd)) }
}

export const GBP_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const
export const MAX_GBP_IMAGE_BYTES = 10 * 1024 * 1024
export const MAX_GBP_IMAGES = 3
const MAX_GBP_IMAGE_SIDE = 2000

export interface GbpReportImage {
  id: string
  name: string
  dataUrl: string
  /** Set once the image is uploaded to the `seo-reports` bucket. */
  path?: string
}

/** Prepare a selection atomically so a failed file never discards existing previews. */
export async function prepareGbpImageSelection(
  files: File[],
  existing: GbpReportImage[],
  replaceId?: string,
  prepare: (file: File) => Promise<string> = prepareGbpImageDataUrl,
  max = MAX_GBP_IMAGES,
  label = 'Google Business Profile images',
): Promise<GbpReportImage[]> {
  if (!files.length) return existing
  if (replaceId && !existing.some(image => image.id === replaceId)) throw new Error('The image to replace is no longer available.')
  if (replaceId ? files.length !== 1 : existing.length + files.length > max) {
    throw new Error(replaceId ? 'Choose one replacement image.' : `You can add up to ${max} ${label}.`)
  }
  const prepared: GbpReportImage[] = []
  // Decode sequentially to bound memory usage for multiple large local files.
  for (const file of files) {
    prepared.push({ id: replaceId ?? crypto.randomUUID(), name: file.name, dataUrl: await prepare(file) })
  }
  return replaceId ? existing.map(image => image.id === replaceId ? prepared[0] : image) : [...existing, ...prepared]
}

export function isSupportedGbpImage(file: Pick<Blob, 'type'>) {
  return GBP_IMAGE_TYPES.includes(file.type as (typeof GBP_IMAGE_TYPES)[number])
}

function matchesImageSignature(bytes: Uint8Array, type: string) {
  if (type === 'image/png') {
    return bytes.length >= 8
      && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((value, index) => bytes[index] === value)
  }
  if (type === 'image/jpeg') {
    return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
  }
  if (type === 'image/webp') {
    return bytes.length >= 12
      && String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF'
      && String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP'
  }
  return false
}

export async function validateGbpImageFile(file: Blob) {
  if (!isSupportedGbpImage(file)) return 'Please select a PNG, JPG, or WEBP image.'
  if (file.size === 0) return 'The selected image is empty.'
  if (file.size > MAX_GBP_IMAGE_BYTES) return 'The image must be 10 MB or smaller.'

  const signature = new Uint8Array(await file.slice(0, 12).arrayBuffer())
  return matchesImageSignature(signature, file.type) ? null : 'The selected file does not contain a valid image.'
}

function blobToDataUrl(file: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '')
    reader.onerror = () => reject(new Error('The image could not be read.'))
    reader.readAsDataURL(file)
  })
}

export async function prepareGbpImageDataUrl(file: File, maxSide = MAX_GBP_IMAGE_SIDE, forceJpeg = false) {
  const validationError = await validateGbpImageFile(file)
  if (validationError) throw new Error(validationError)

  const source = await blobToDataUrl(file)
  const image = await new Promise<HTMLImageElement>((resolve, reject) => {
    const element = new Image()
    element.onload = () => resolve(element)
    element.onerror = () => reject(new Error('The selected file could not be decoded as an image.'))
    element.src = source
  })

  const scale = Math.min(1, maxSide / image.naturalWidth, maxSide / image.naturalHeight)
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
  const context = canvas.getContext('2d')
  if (!context) throw new Error('The image could not be prepared for the PDF.')

  if (forceJpeg) {
    // JPEG has no alpha channel; paint white so transparent screenshots do not turn black.
    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, canvas.width, canvas.height)
  }
  context.drawImage(image, 0, 0, canvas.width, canvas.height)
  return file.type === 'image/png' && !forceJpeg
    ? canvas.toDataURL('image/png')
    : canvas.toDataURL('image/jpeg', 0.9)
}

/** SEO action pages from the team's official quarterly template, in report order. */
export const SEO_ACTION_SECTIONS = [
  {
    id: 'posts',
    title: 'Google Posts',
    text: 'We have created and published posts directly on your Google listing; these posts help you reach more customers and induce interaction with your business straight from the Google Search Engine. As a result, we are generating constant exposure to your business, enhancing your overall SEO, and improving your communication with your clients and new potential customers.',
    defaultIncluded: true,
  },
  {
    id: 'listings',
    title: 'Local Listings & Business Directories',
    text: 'A comprehensive local listing strategy is great for SEO as they build your visibility, provide plenty of information about your business and help drive backlinks to your website which improves your overall SEO. Our team is claiming new listings, updating, and enhancing them for the benefit of your business.',
    defaultIncluded: true,
  },
  {
    id: 'listings-enhancement',
    title: 'Local Listings Enhancement',
    text: 'Beyond claiming new listings, we continuously enhance the ones your business already has. We review each directory to keep your business name, address, phone number, hours and website consistent, and we add photos, service descriptions and categories wherever the platform allows it. Complete and accurate listings build trust with your customers and send stronger relevance signals to search engines.',
    defaultIncluded: true,
  },
  {
    id: 'reviews',
    title: 'Reputation Management & Reviews',
    text: 'We are constantly monitoring reviews and interacting with users or your customers. Any negative reviews are evaluated, communicated to you and adequately managed. We have edited and published reviews on multiple local listings in all applicable search engines and directories. See below a few samples:',
    defaultIncluded: true,
  },
  {
    id: 'content',
    title: 'Content Creation',
    text: 'We have created and published new content for your website during this period. Fresh, relevant content answers the questions your customers are searching for, expands the range of searches your website can appear in, and gives search engines more reasons to show your business in their results. See below some of the content published this quarter:',
    defaultIncluded: false,
  },
  {
    id: 'sitemap',
    title: 'Sitemap Updated and Submission',
    text: "We have updated your website sitemap to reflect changes and additions to the website. A sitemap is a file that provides an organized list of a website's pages, making it easier for search engines like Google to find and understand them. This helps with the process of indexing, which is when search engines store information about these pages in their database so they can show them as results when someone performs a search. In short, a sitemap acts as a guide to make the website's pages easier to find and appear in search results.",
    defaultIncluded: true,
  },
  {
    id: 'health-score',
    title: 'Website Health Score',
    text: 'The site health score summarizes the technical condition of your website, based on an audit of issues such as crawl errors, page speed, security and on-page structure. We monitor this score and address the issues found to keep your website in good technical shape for search engines. See below the evolution of the score during this period.',
    defaultIncluded: true,
  },
  {
    id: 'site-speed',
    title: 'Site Speed',
    text: 'We regularly test how fast your website loads on mobile phones and desktop computers with Google PageSpeed Insights. Speed shapes the visitor experience and is one of the signals Google uses to evaluate your pages. See below the latest results for the mobile and desktop versions of your website.',
    defaultIncluded: true,
  },
] as const

const NOV_JAN = { label: 'Nov–Jan', months: [11, 12, 1] }
const MAY_JUL = { label: 'May–Jul', months: [5, 6, 7] }

/** Audits that only apply to some quarters; pre-selected when the report period falls in their season. */
export const SEASONAL_SECTIONS = [
  {
    id: 'meta-tags',
    title: 'Meta Titles & Descriptions Optimization',
    text: "We reviewed and optimized the meta titles and meta descriptions of your website's key pages. These are the title and short summary that appear for your pages in Google's search results. Clear, relevant and well-sized metadata helps search engines understand each page and encourages more people to click through to your website.",
    season: NOV_JAN,
  },
  {
    id: 'broken-links',
    title: 'Broken Links Review',
    text: "We scanned your website for broken links, which are links that lead to pages that no longer exist or return an error. Broken links interrupt your visitors' experience and waste the time search engines spend crawling your website. See below the status of the links detected and corrected during this period.",
    season: NOV_JAN,
  },
  {
    id: 'image-optimization',
    title: 'Image Optimization',
    text: 'We optimized the images on your website by compressing their file size, using modern web formats and adding descriptive alternative text. Lighter images make your pages load faster, especially on mobile devices, and descriptive alternative text helps search engines understand and display your images in search results.',
    season: MAY_JUL,
  },
  {
    id: 'plagiarism',
    title: 'Content Originality Review',
    text: 'We audited your website content for originality and duplication. Search engines favor unique content, and duplicated text, whether copied from other websites or repeated across your own pages, can limit how well your pages perform in search results. See below the results of the review and the actions taken.',
    season: MAY_JUL,
  },
] as const

/** Month (1-12) at the middle of the period, so a Nov 3 – Jan 31 report counts as Nov–Jan. */
export function getPeriodMidMonth(period: QuarterlyReportPeriod) {
  const middle = (Date.parse(period.startDate) + Date.parse(period.endDate)) / 2
  return new Date(middle).getUTCMonth() + 1
}

export const MAX_SECTION_IMAGES = 6
const MAX_SECTION_IMAGE_SIDE = 1600

export interface ReportSectionState {
  id: string
  title: string
  text: string
  included: boolean
  images: GbpReportImage[]
  /** Set on seasonal audits, e.g. 'Nov–Jan'. */
  seasonLabel?: string
  /** Added by the user in the modal; title is editable and the section can be deleted. */
  custom?: boolean
}

/** Highlights: user-added pages (title, description and 2-4 photos), stored as custom sections. */
export const MAX_CUSTOM_SECTIONS = 4
export const MIN_HIGHLIGHT_IMAGES = 2
export const MAX_HIGHLIGHT_IMAGES = 4
const SECTION_IMAGE_LIMITS: Record<string, number> = { posts: 12, 'site-speed': 2 }

export function getSectionImageLimit(section: Pick<ReportSectionState, 'id' | 'custom'>) {
  return section.custom ? MAX_HIGHLIGHT_IMAGES : SECTION_IMAGE_LIMITS[section.id] ?? MAX_SECTION_IMAGES
}

export function createCustomSection(): ReportSectionState {
  return { id: crypto.randomUUID(), title: '', text: '', included: true, images: [], custom: true }
}

/** Blocks generation while a highlight has no title or fewer than 2 photos. */
export function validateCustomSections(sections: ReportSectionState[]) {
  const highlights = sections.filter(section => section.custom)
  if (highlights.some(section => !section.title.trim())) return 'Add a title to every highlight.'
  if (highlights.some(section => section.images.length < MIN_HIGHLIGHT_IMAGES)) return `Each highlight needs ${MIN_HIGHLIGHT_IMAGES} to ${MAX_HIGHLIGHT_IMAGES} photos.`
  return null
}

export function createDefaultReportSections(period?: QuarterlyReportPeriod): ReportSectionState[] {
  const month = period ? getPeriodMidMonth(period) : null
  return [
    ...SEO_ACTION_SECTIONS.map(section => ({ id: section.id, title: section.title, text: section.text, included: section.defaultIncluded, images: [] })),
    ...SEASONAL_SECTIONS.map(section => ({
      id: section.id,
      title: section.title,
      text: section.text,
      included: month !== null && (section.season.months as readonly number[]).includes(month),
      images: [],
      seasonLabel: section.season.label,
    })),
  ]
}

/** Section evidence is re-encoded as JPEG so a report with many screenshots stays within storage limits. */
export function prepareSectionImageDataUrl(file: File) {
  return prepareGbpImageDataUrl(file, MAX_SECTION_IMAGE_SIDE, true)
}
