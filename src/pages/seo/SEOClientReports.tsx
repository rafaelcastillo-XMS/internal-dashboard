import { useState, useEffect, useCallback, useRef } from 'react'
import { Download, Trash2, FileText } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useSEODashboardState, formatDateLabel } from '@/features/seo/hooks/useSEODashboardState'
import { QuarterlyReportConfigModal, GBP_IMAGE_TARGET } from '@/features/seo/components/QuarterlyReportConfigModal'
import { safeDomain } from '@/features/seo/lib/exportQuarterlySeoReport'
import { buildClientQuarterlyReportBlob } from '@/features/seo/lib/exportClientQuarterlyReport'
import type { QuarterlyReportData, AhrefsSnapshot } from '@/features/seo/lib/exportClientQuarterlyReport'
import {
  createCustomSection,
  createDefaultReportSections,
  validateCustomSections,
  getDefaultReportPeriod,
  validateReportPeriod,
  MAX_SECTION_IMAGES,
  prepareGbpImageDataUrl,
  prepareGbpImageSelection,
  prepareSectionImageDataUrl,
  type GbpReportImage,
  type QuarterlyReportPeriod,
  type ReportSectionState,
} from '@/features/seo/lib/quarterlyReportConfig'

interface ReportRow {
  id: number
  title: string
  start_date: string | null
  end_date: string | null
  storage_path: string
  created_at: string
}

const BUCKET = 'seo-reports'

export function SEOClientReports() {
  const state = useSEODashboardState()
  const [reports, setReports] = useState<ReportRow[]>([])
  const [loadingList, setLoadingList] = useState(false)
  const [generating, setGenerating] = useState(false)
  const [title, setTitle] = useState('')
  const [error, setError] = useState('')
  const [configOpen, setConfigOpen] = useState(false)
  const [reportPeriod, setReportPeriod] = useState<QuarterlyReportPeriod | null>(null)
  const [gbpImages, setGbpImages] = useState<GbpReportImage[]>([])
  const [reportSections, setReportSections] = useState<ReportSectionState[]>(createDefaultReportSections)
  const [preparingTarget, setPreparingTarget] = useState<string | null>(null)
  const [imageError, setImageError] = useState<{ target: string; message: string } | null>(null)
  const imageRequestId = useRef(0)
  const imageBusy = useRef(false)

  const loadReports = useCallback(async () => {
    if (!state.selectedClientId) { setReports([]); return }
    setLoadingList(true)
    const { data } = await supabase
      .from('seo_client_reports')
      .select('id, title, start_date, end_date, storage_path, created_at')
      .eq('client_id', state.selectedClientId)
      .order('created_at', { ascending: false })
    setReports(data ?? [])
    setLoadingList(false)
  }, [state.selectedClientId])

  useEffect(() => { loadReports() }, [loadReports])

  function openReportConfig() {
    const period = getDefaultReportPeriod()
    setReportPeriod(period)
    setReportSections(createDefaultReportSections(period))
    setError('')
    setImageError(null)
    setConfigOpen(true)
  }

  function closeReportConfig() {
    if (generating) return
    setConfigOpen(false)
    resetReportInputs()
  }

  function resetReportInputs() {
    imageRequestId.current += 1
    imageBusy.current = false
    setGbpImages([])
    setReportSections(createDefaultReportSections())
    setPreparingTarget(null)
    setImageError(null)
  }

  function setTargetImages(target: string, update: (images: GbpReportImage[]) => GbpReportImage[]) {
    if (target === GBP_IMAGE_TARGET) setGbpImages(update)
    else setReportSections(current => current.map(section => section.id === target ? { ...section, images: update(section.images) } : section))
  }

  function changePeriod(period: QuarterlyReportPeriod) {
    setReportPeriod(period)
    // Seasonal audits follow the period; fixed SEO actions keep the user's choices.
    const defaults = createDefaultReportSections(period)
    setReportSections(current => current.map(section => section.seasonLabel
      ? { ...section, included: defaults.find(item => item.id === section.id)?.included ?? section.included }
      : section))
  }

  function addCustomSection() {
    setReportSections(current => [...current, createCustomSection()])
  }

  function removeCustomSection(id: string) {
    if (generating || imageBusy.current) return
    setReportSections(current => current.filter(section => section.id !== id))
  }

  function updateSection(id: string, change: Partial<Pick<ReportSectionState, 'included' | 'text' | 'title'>>) {
    setReportSections(current => current.map(section => section.id === id ? { ...section, ...change } : section))
  }

  function removeImage(target: string, id: string) {
    if (generating || imageBusy.current) return
    setTargetImages(target, images => images.filter(image => image.id !== id))
    setImageError(null)
  }

  async function handleImageChange(target: string, files: File[], replaceId?: string) {
    if (!files.length || generating || imageBusy.current) return
    const requestId = imageRequestId.current + 1
    imageRequestId.current = requestId
    imageBusy.current = true
    setPreparingTarget(target)
    setImageError(null)
    try {
      const section = reportSections.find(item => item.id === target)
      const images = section
        ? await prepareGbpImageSelection(files, section.images, replaceId, prepareSectionImageDataUrl, MAX_SECTION_IMAGES, `${section.title} images`)
        : await prepareGbpImageSelection(files, gbpImages, replaceId, prepareGbpImageDataUrl)
      if (requestId !== imageRequestId.current) return
      setTargetImages(target, () => images)
    } catch (imagePreparationError) {
      if (requestId !== imageRequestId.current) return
      setImageError({ target, message: imagePreparationError instanceof Error ? imagePreparationError.message : 'The image could not be prepared.' })
    } finally {
      if (requestId === imageRequestId.current) {
        imageBusy.current = false
        setPreparingTarget(null)
      }
    }
  }

  async function handleGenerate() {
    if (!state.selectedClientId || !state.selectedGscSite || !reportPeriod || generating || imageBusy.current) return
    const periodError = validateReportPeriod(reportPeriod)
    const sectionError = periodError ?? validateCustomSections(reportSections)
    if (sectionError) { setError(sectionError); return }
    setGenerating(true)
    setError('')
    try {
      const { startDate, endDate } = reportPeriod
      const domain = safeDomain(state.selectedGscSite)

      const reportParams = new URLSearchParams({ site: state.selectedGscSite, ga4: state.selectedGa4Id, startDate, endDate })
      const reportRes = await fetch(`/api/seo/quarterly-report?${reportParams}`)
      const reportJson = await reportRes.json()
      if (!reportRes.ok || reportJson.error) throw new Error(reportJson.error ?? 'Could not generate the report')
      const data = reportJson as QuarterlyReportData

      const [snapshotsRes, psiRes, profileRes] = await Promise.allSettled([
        supabase.from('seo_ahrefs_snapshots').select('snapshot_date, domain_rating, organic_traffic, organic_keywords, backlinks, referring_domains')
          .eq('client', state.clientName).order('snapshot_date', { ascending: false }).limit(2),
        fetch(`/api/seo/pagespeed?url=${encodeURIComponent(`https://${domain}`)}`).then((r) => r.ok ? r.json() : null),
        supabase.from('client_profiles').select('logo_url').eq('client_id', state.selectedClientId).maybeSingle(),
      ])

      const ahrefsSnapshots = snapshotsRes.status === 'fulfilled' ? (snapshotsRes.value.data as AhrefsSnapshot[] | null) ?? [] : []
      const psiScore = psiRes.status === 'fulfilled' && psiRes.value ? psiRes.value.score ?? null : null
      const clientLogoUrl = profileRes.status === 'fulfilled' ? profileRes.value.data?.logo_url ?? '' : ''

      const blob = await buildClientQuarterlyReportBlob({
        data,
        clientName: state.clientName || domain,
        psiScore,
        ahrefsSnapshots,
        clientLogoUrl,
        gbpImageUrls: gbpImages.map(image => image.dataUrl),
        sections: reportSections.filter(section => section.included).map(section => ({ title: section.title, text: section.text, images: section.images.map(image => image.dataUrl), group: section.custom ? 'custom' as const : section.seasonLabel ? 'seasonal' as const : undefined })),
      })

      const path = `${state.selectedClientId}/${Date.now()}.pdf`
      const { error: uploadError } = await supabase.storage.from(BUCKET).upload(path, blob, { contentType: 'application/pdf' })
      if (uploadError) throw uploadError

      const { error: insertError } = await supabase.from('seo_client_reports').insert({
        client_id: state.selectedClientId,
        client_name: state.clientName,
        title: title.trim(),
        start_date: startDate,
        end_date: endDate,
        storage_path: path,
      })
      if (insertError) {
        await supabase.storage.from(BUCKET).remove([path])
        throw insertError
      }

      setTitle('')
      resetReportInputs()
      setConfigOpen(false)
      await loadReports()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not generate the report')
    } finally {
      setGenerating(false)
    }
  }

  async function handleDownload(row: ReportRow) {
    const { data } = supabase.storage.from(BUCKET).getPublicUrl(row.storage_path)
    if (data?.publicUrl) window.open(data.publicUrl, '_blank', 'noopener,noreferrer')
  }

  async function handleDelete(row: ReportRow) {
    if (!window.confirm('Delete this report? This action cannot be undone.')) return
    await supabase.storage.from(BUCKET).remove([row.storage_path])
    await supabase.from('seo_client_reports').delete().eq('id', row.id)
    setReports((current) => current.filter((r) => r.id !== row.id))
  }

  return (
    <div className="mx-auto max-w-screen-2xl">
      <div className="mb-8">
        <h1 className="text-2xl font-bold text-black dark:text-[#E2E5E9]">Reports</h1>
        <p className="mt-1 text-sm text-body dark:text-bodydark">
          {state.clientName ? `History of quarterly reports generated for ${state.clientName}.` : 'Select a client to view their report history.'}
        </p>
      </div>

      <div className="mb-6 flex justify-end rounded-xl border border-stroke bg-white px-5 py-4 dark:border-strokedark dark:bg-boxdark">
        <button
          onClick={openReportConfig}
          disabled={!state.selectedClientId || !state.selectedGscSite}
          className="flex items-center gap-2 rounded-lg bg-[#1A72D9] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#1A72D9]/90 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <FileText className="h-4 w-4" />
          Generate Report
        </button>
      </div>

      {error && (
        <div className="mb-6 rounded-lg border border-danger/20 bg-danger/5 px-4 py-3 text-sm text-danger">{error}</div>
      )}

      <div className="overflow-hidden rounded-xl border border-stroke bg-white dark:border-strokedark dark:bg-boxdark">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-stroke bg-[var(--bg-subtle)] dark:border-strokedark">
              <th className="px-6 py-3 font-semibold text-body dark:text-bodydark">Title</th>
              <th className="px-6 py-3 font-semibold text-body dark:text-bodydark">Period Covered</th>
              <th className="px-6 py-3 font-semibold text-body dark:text-bodydark">Generated On</th>
              <th className="px-6 py-3 font-semibold text-body dark:text-bodydark">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stroke dark:divide-strokedark">
            {reports.map((row) => (
              <tr key={row.id}>
                <td className="px-6 py-4 text-black dark:text-[#E2E5E9]">
                  {row.title || 'Untitled report'}
                </td>
                <td className="px-6 py-4 text-body dark:text-bodydark">
                  {row.start_date && row.end_date ? formatDateLabel(row.start_date, row.end_date) : '—'}
                </td>
                <td className="px-6 py-4 text-body dark:text-bodydark">
                  {new Date(row.created_at).toLocaleDateString('en-US', { day: 'numeric', month: 'long', year: 'numeric' })}
                </td>
                <td className="px-6 py-4">
                  <div className="flex items-center gap-3">
                    <button onClick={() => handleDownload(row)} className="flex items-center gap-1.5 text-xs font-semibold text-[#1A72D9] hover:underline">
                      <Download className="h-3.5 w-3.5" /> Download
                    </button>
                    <button onClick={() => handleDelete(row)} className="flex items-center gap-1.5 text-xs font-semibold text-danger hover:underline">
                      <Trash2 className="h-3.5 w-3.5" /> Delete
                    </button>
                  </div>
                </td>
              </tr>
            ))}
            {reports.length === 0 && (
              <tr>
                <td colSpan={4} className="px-6 py-10 text-center text-body dark:text-bodydark">
                  {loadingList ? 'Loading…' : state.selectedClientId ? 'No reports have been generated for this client yet.' : 'Select a client in the sidebar.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {configOpen && reportPeriod && (
        <QuarterlyReportConfigModal
          period={reportPeriod}
          title={title}
          images={gbpImages}
          sections={reportSections}
          imageError={imageError}
          reportError={error}
          preparingTarget={preparingTarget}
          generating={generating}
          onTitleChange={setTitle}
          onPeriodChange={changePeriod}
          onImageChange={(target, files, replaceId) => { void handleImageChange(target, files, replaceId) }}
          onRemoveImage={removeImage}
          onSectionChange={updateSection}
          onAddSection={addCustomSection}
          onRemoveSection={removeCustomSection}
          onClose={closeReportConfig}
          onGenerate={() => { void handleGenerate() }}
        />
      )}
    </div>
  )
}
