import { createDefaultReportSections, type GbpReportImage, type QuarterlyReportPeriod, type ReportSectionState } from './quarterlyReportConfig'

/** Screenshot stored in the `seo-reports` bucket. */
export interface SavedReportImage { id: string; name: string; path: string }

export interface SavedReportConfig {
  version: 1
  period: QuarterlyReportPeriod
  gbpImages: SavedReportImage[]
  sections: (Omit<ReportSectionState, 'images'> & { images: SavedReportImage[] })[]
}

export interface ReportInputs {
  period: QuarterlyReportPeriod
  gbpImages: GbpReportImage[]
  sections: ReportSectionState[]
}

const saved = (images: GbpReportImage[]): SavedReportImage[] =>
  images.map(({ id, name, path }) => {
    if (!path) throw new Error(`Image ${name} has not been uploaded.`)
    return { id, name, path }
  })

/** Inputs whose images already carry a storage path → JSON stored in seo_client_reports.config. */
export function toSavedConfig({ period, gbpImages, sections }: ReportInputs): SavedReportConfig {
  return {
    version: 1,
    period,
    gbpImages: saved(gbpImages),
    sections: sections.map(section => ({ ...section, images: saved(section.images) })),
  }
}

/** Rebuild modal inputs; reports saved before drafts existed only have their dates. */
export async function fromSavedConfig(
  config: SavedReportConfig | null,
  fallbackPeriod: QuarterlyReportPeriod,
  loadImage: (path: string) => Promise<string>,
): Promise<ReportInputs> {
  if (!config) return { period: fallbackPeriod, gbpImages: [], sections: createDefaultReportSections(fallbackPeriod) }
  const load = (images: SavedReportImage[]) => Promise.all(images.map(async image => ({ ...image, dataUrl: await loadImage(image.path) })))
  const sections: ReportSectionState[] = await Promise.all(config.sections.map(async section => ({
    ...section,
    ...(section.id === 'health-score' && { included: true, seasonLabel: undefined }),
    images: await load(section.images),
  })))
  // Template pages added after the draft was saved (e.g. Site Speed) go before the highlights.
  const missing = createDefaultReportSections(config.period).filter(section => !sections.some(saved => saved.id === section.id))
  const firstCustom = sections.findIndex(section => section.custom)
  if (missing.length) sections.splice(firstCustom < 0 ? sections.length : firstCustom, 0, ...missing)
  return { period: config.period, gbpImages: await load(config.gbpImages), sections }
}

/** Storage paths a report references (PDF + screenshots). */
export function reportPaths(storagePath: string | null, config: SavedReportConfig | null) {
  const paths = config ? [...config.gbpImages, ...config.sections.flatMap(section => section.images)].map(image => image.path) : []
  return storagePath ? [storagePath, ...paths] : paths
}
