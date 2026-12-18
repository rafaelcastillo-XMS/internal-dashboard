import { useState, useEffect, useCallback, useRef } from 'react'
import { Archive, ArchiveRestore, Download, FileText, Loader2, Pencil, Trash2 } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useDashboardAccess } from '@/context/useDashboardAccess'
import { fromSavedConfig, reportPaths, toSavedConfig, type SavedReportConfig } from '@/features/seo/lib/reportDrafts'
import { useSEODashboardState, formatDateLabel } from '@/features/seo/hooks/useSEODashboardState'
import { QuarterlyReportConfigModal, GBP_IMAGE_TARGET } from '@/features/seo/components/QuarterlyReportConfigModal'
import { safeDomain } from '@/features/seo/lib/exportQuarterlySeoReport'
import { buildClientQuarterlyReportBlob } from '@/features/seo/lib/exportClientQuarterlyReport'
import type { QuarterlyReportData } from '@/features/seo/lib/exportClientQuarterlyReport'
import {
  createCustomSection,
  createDefaultReportSections,
  validateCustomSections,
  getDefaultReportPeriod,
  validateReportPeriod,
  getSectionImageLimit,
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
  storage_path: string | null
  status: 'draft' | 'generated'
  config: SavedReportConfig | null
  archived_at: string | null
  created_at: string
  updated_at: string
}

const BUCKET = 'seo-reports'

function readAsDataUrl(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(new Error('A saved image could not be read.'))
    reader.readAsDataURL(blob)
  })
}

export function SEOClientReports() {
  const state = useSEODashboardState()
  const { isSuperadmin } = useDashboardAccess()
  const [reports, setReports] = useState<ReportRow[]>([])
  const [loadingList, setLoadingList] = useState(false)
  const [generating, setGenerating] = useState(false)
  const [savingDraft, setSavingDraft] = useState(false)
  const [editingRow, setEditingRow] = useState<ReportRow | null>(null)
  const [openingId, setOpeningId] = useState<number | null>(null)
  const [showArchived, setShowArchived] = useState(false)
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
  const reportDataCache = useRef<{ key: string; data: QuarterlyReportData; logoUrl: string } | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [previewStatus, setPreviewStatus] = useState<string | null>(null)
  const [previewError, setPreviewError] = useState('')

  const loadReports = useCallback(async () => {
    if (!state.selectedClientId) { setReports([]); return }
    setLoadingList(true)
    const { data } = await supabase
      .from('seo_client_reports')
      .select('id, title, start_date, end_date, storage_path, status, config, archived_at, created_at, updated_at')
      .eq('client_id', state.selectedClientId)
      .order('updated_at', { ascending: false })
    setReports((data ?? []) as ReportRow[])
    setLoadingList(false)
  }, [state.selectedClientId])

  useEffect(() => { loadReports() }, [loadReports])

  function openReportConfig() {
    const period = getDefaultReportPeriod()
    setEditingRow(null)
    setTitle('')
    setReportPeriod(period)
    setReportSections(createDefaultReportSections(period))
    setError('')
    setImageError(null)
    setConfigOpen(true)
  }

  async function openEditReport(row: ReportRow) {
    if (openingId !== null) return
    setOpeningId(row.id)
    setError('')
    try {
      const fallback = getDefaultReportPeriod()
      const inputs = await fromSavedConfig(
        row.config,
        row.start_date && row.end_date ? { startDate: row.start_date, endDate: row.end_date } : fallback,
        async (path) => {
          const { data, error: downloadError } = await supabase.storage.from(BUCKET).download(path)
          if (downloadError || !data) throw new Error('A saved image could not be loaded.')
          return readAsDataUrl(data)
        },
      )
      resetReportInputs()
      setReportPeriod(inputs.period)
      setGbpImages(inputs.gbpImages)
      setReportSections(inputs.sections)
      setTitle(row.title)
      setEditingRow(row)
      setConfigOpen(true)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not open the report')
    } finally {
      setOpeningId(null)
    }
  }

  function closeReportConfig() {
    if (generating) return
    setConfigOpen(false)
    setEditingRow(null)
    setTitle('')
    resetReportInputs()
  }

  function resetReportInputs() {
    reportDataCache.current = null
    setPreviewUrl(current => {
      if (current) URL.revokeObjectURL(current)
      return null
    })
    setPreviewError('')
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
        ? await prepareGbpImageSelection(files, section.images, replaceId, prepareSectionImageDataUrl, getSectionImageLimit(section), `${section.title || 'highlight'} images`)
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

  async function buildReportPdf(site: string, { startDate, endDate }: QuarterlyReportPeriod, onProgress: (step: string) => void = () => {}) {
    const domain = safeDomain(site)
    const reportParams = new URLSearchParams({ site, ga4: state.selectedGa4Id, startDate, endDate })
    const key = reportParams.toString()
    // Previews and the final PDF reuse the same API data while the modal stays open.
    if (reportDataCache.current?.key !== key) {
      onProgress('Loading Search Console, Analytics and sitemap data…')
      const reportRes = await fetch(`/api/seo/quarterly-report?${reportParams}`)
      const reportJson = await reportRes.json()
      if (!reportRes.ok || reportJson.error) throw new Error(reportJson.error ?? 'Could not generate the report')
      const profile = await supabase.from('client_profiles').select('logo_url').eq('client_id', state.selectedClientId).maybeSingle()
      reportDataCache.current = { key, data: reportJson as QuarterlyReportData, logoUrl: profile.data?.logo_url ?? '' }
    }
    const { data, logoUrl } = reportDataCache.current
    onProgress('Building the report pages…')
    return buildClientQuarterlyReportBlob({
      data,
      clientName: state.clientName || domain,
      clientLogoUrl: logoUrl,
      gbpImageUrls: gbpImages.map(image => image.dataUrl),
      sections: reportSections.filter(section => section.included).map(section => ({ id: section.id, title: section.title, text: section.text, images: section.images.map(image => image.dataUrl), group: section.custom ? 'custom' as const : section.seasonLabel ? 'seasonal' as const : undefined })),
    })
  }

  async function refreshPreview() {
    if (!state.selectedGscSite || !reportPeriod || previewStatus || generating) return
    const periodError = validateReportPeriod(reportPeriod)
    if (periodError) { setPreviewError(periodError); return }
    setPreviewError('')
    try {
      const blob = await buildReportPdf(state.selectedGscSite, reportPeriod, setPreviewStatus)
      setPreviewUrl(current => {
        if (current) URL.revokeObjectURL(current)
        return URL.createObjectURL(blob)
      })
    } catch (err) {
      setPreviewError(err instanceof Error ? err.message : 'Could not build the preview')
    } finally {
      setPreviewStatus(null)
    }
  }

  /** Upload screenshots that are not in storage yet; new paths are pushed to `uploaded` for rollback. */
  async function uploadImages(clientId: string, images: GbpReportImage[], uploaded: string[]) {
    const result: GbpReportImage[] = []
    for (const image of images) {
      if (image.path) { result.push(image); continue }
      const blob = await (await fetch(image.dataUrl)).blob()
      const path = `${clientId}/images/${crypto.randomUUID()}.${blob.type === 'image/png' ? 'png' : 'jpg'}`
      const { error: uploadError } = await supabase.storage.from(BUCKET).upload(path, blob, { contentType: blob.type })
      if (uploadError) throw uploadError
      uploaded.push(path)
      result.push({ ...image, path })
    }
    return result
  }

  async function saveReport(status: ReportRow['status']) {
    const clientId = state.selectedClientId
    if (!clientId || !reportPeriod || generating || imageBusy.current) return
    if (status === 'generated' && !state.selectedGscSite) return
    const periodError = validateReportPeriod(reportPeriod)
    const sectionError = periodError ?? (status === 'generated' ? validateCustomSections(reportSections) : null)
    if (sectionError) { setError(sectionError); return }
    setGenerating(true)
    setSavingDraft(status === 'draft')
    setError('')
    const uploaded: string[] = []
    try {
      let storagePath = editingRow?.storage_path ?? null
      if (status === 'generated') {
        const blob = await buildReportPdf(state.selectedGscSite, reportPeriod)
        storagePath = `${clientId}/${Date.now()}.pdf`
        const { error: uploadError } = await supabase.storage.from(BUCKET).upload(storagePath, blob, { contentType: 'application/pdf' })
        if (uploadError) throw uploadError
        uploaded.push(storagePath)
      }

      const gbp = await uploadImages(clientId, gbpImages, uploaded)
      const sections: ReportSectionState[] = []
      for (const section of reportSections) sections.push({ ...section, images: await uploadImages(clientId, section.images, uploaded) })
      const config = toSavedConfig({ period: reportPeriod, gbpImages: gbp, sections })

      const row = {
        client_id: clientId,
        client_name: state.clientName,
        title: title.trim(),
        start_date: reportPeriod.startDate,
        end_date: reportPeriod.endDate,
        storage_path: storagePath,
        status,
        config,
        updated_at: new Date().toISOString(),
      }
      const { error: saveError } = editingRow
        ? await supabase.from('seo_client_reports').update(row).eq('id', editingRow.id)
        : await supabase.from('seo_client_reports').insert(row)
      if (saveError) throw new Error(saveError.message)

      if (editingRow) {
        // The previous PDF and removed screenshots are no longer referenced.
        const keep = new Set(reportPaths(storagePath, config))
        const stale = reportPaths(editingRow.storage_path, editingRow.config).filter(path => !keep.has(path))
        if (stale.length) await supabase.storage.from(BUCKET).remove(stale)
      }

      setTitle('')
      setEditingRow(null)
      resetReportInputs()
      setConfigOpen(false)
      await loadReports()
    } catch (err) {
      if (uploaded.length) await supabase.storage.from(BUCKET).remove(uploaded)
      setError(err instanceof Error ? err.message : 'Could not save the report')
    } finally {
      setGenerating(false)
      setSavingDraft(false)
    }
  }

  async function handleDownload(row: ReportRow) {
    if (!row.storage_path) return
    const { data } = supabase.storage.from(BUCKET).getPublicUrl(row.storage_path)
    if (data?.publicUrl) window.open(data.publicUrl, '_blank', 'noopener,noreferrer')
  }

  async function setArchived(row: ReportRow, archived: boolean) {
    const archived_at = archived ? new Date().toISOString() : null
    const { error: archiveError } = await supabase.from('seo_client_reports').update({ archived_at }).eq('id', row.id)
    if (archiveError) { setError(archiveError.message); return }
    setReports(current => current.map(r => r.id === row.id ? { ...r, archived_at } : r))
  }

  async function handleDelete(row: ReportRow) {
    if (!isSuperadmin) return
    const confirmation = state.clientName || 'DELETE'
    const typed = window.prompt(`This permanently deletes "${row.title || 'Untitled report'}", its PDF and screenshots.\n\nType ${confirmation} to confirm.`)
    if (typed === null) return
    if (typed.trim() !== confirmation) { setError('The confirmation text did not match. Nothing was deleted.'); return }
    // RLS lets only the superadmin delete; an empty result means the row was not removed.
    const { data, error: deleteError } = await supabase.from('seo_client_reports').delete().eq('id', row.id).select('id')
    if (deleteError || !data?.length) { setError(deleteError?.message ?? 'Only the super admin can delete reports.'); return }
    const paths = reportPaths(row.storage_path, row.config)
    if (paths.length) await supabase.storage.from(BUCKET).remove(paths)
    setReports(current => current.filter(r => r.id !== row.id))
  }

  const archivedCount = reports.filter(row => row.archived_at).length
  const visibleReports = reports.filter(row => showArchived ? row.archived_at : !row.archived_at)

  return (
    <div className="mx-auto max-w-screen-2xl">
      <div className="mb-8">
        <h1 className="text-2xl font-bold text-black dark:text-[#E2E5E9]">Reports</h1>
        <p className="mt-1 text-sm text-body dark:text-bodydark">
          {state.clientName ? `Drafts and generated reports for ${state.clientName}.` : 'Select a client to view their report history.'}
        </p>
      </div>

      <div className="mb-6 flex items-center justify-between gap-3 rounded-xl border border-stroke bg-white px-5 py-4 dark:border-strokedark dark:bg-boxdark">
        <label className="flex items-center gap-2 text-sm text-body dark:text-bodydark">
          <input type="checkbox" checked={showArchived} onChange={(event) => setShowArchived(event.target.checked)} />
          Show archived ({archivedCount})
        </label>
        <button
          onClick={openReportConfig}
          disabled={!state.selectedClientId || !state.selectedGscSite}
          className="flex items-center gap-2 rounded-lg bg-[#1A72D9] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#1A72D9]/90 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <FileText className="h-4 w-4" />
          New Report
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
              <th className="px-6 py-3 font-semibold text-body dark:text-bodydark">Status</th>
              <th className="px-6 py-3 font-semibold text-body dark:text-bodydark">Period Covered</th>
              <th className="px-6 py-3 font-semibold text-body dark:text-bodydark">Last Updated</th>
              <th className="px-6 py-3 font-semibold text-body dark:text-bodydark">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stroke dark:divide-strokedark">
            {visibleReports.map((row) => (
              <tr key={row.id}>
                <td className="px-6 py-4 text-black dark:text-[#E2E5E9]">
                  {row.title || 'Untitled report'}
                </td>
                <td className="px-6 py-4">
                  <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${row.status === 'draft' ? 'bg-warning/10 text-warning' : 'bg-success/10 text-success'}`}>
                    {row.status === 'draft' ? 'Draft' : 'Generated'}
                  </span>
                </td>
                <td className="px-6 py-4 text-body dark:text-bodydark">
                  {row.start_date && row.end_date ? formatDateLabel(row.start_date, row.end_date) : '—'}
                </td>
                <td className="px-6 py-4 text-body dark:text-bodydark">
                  {new Date(row.updated_at).toLocaleDateString('en-US', { day: 'numeric', month: 'long', year: 'numeric' })}
                </td>
                <td className="px-6 py-4">
                  <div className="flex items-center gap-3">
                    {row.storage_path && (
                      <button onClick={() => handleDownload(row)} className="flex items-center gap-1.5 text-xs font-semibold text-[#1A72D9] hover:underline">
                        <Download className="h-3.5 w-3.5" /> Download
                      </button>
                    )}
                    {row.archived_at ? (
                      <>
                        <button onClick={() => { void setArchived(row, false) }} className="flex items-center gap-1.5 text-xs font-semibold text-[#1A72D9] hover:underline">
                          <ArchiveRestore className="h-3.5 w-3.5" /> Restore
                        </button>
                        {isSuperadmin && (
                          <button onClick={() => { void handleDelete(row) }} className="flex items-center gap-1.5 text-xs font-semibold text-danger hover:underline">
                            <Trash2 className="h-3.5 w-3.5" /> Delete
                          </button>
                        )}
                      </>
                    ) : (
                      <>
                        <button onClick={() => { void openEditReport(row) }} disabled={openingId !== null} className="flex items-center gap-1.5 text-xs font-semibold text-[#1A72D9] hover:underline disabled:opacity-50">
                          {openingId === row.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Pencil className="h-3.5 w-3.5" />} Edit
                        </button>
                        <button onClick={() => { void setArchived(row, true) }} className="flex items-center gap-1.5 text-xs font-semibold text-body hover:underline dark:text-bodydark">
                          <Archive className="h-3.5 w-3.5" /> Archive
                        </button>
                      </>
                    )}
                  </div>
                </td>
              </tr>
            ))}
            {visibleReports.length === 0 && (
              <tr>
                <td colSpan={5} className="px-6 py-10 text-center text-body dark:text-bodydark">
                  {loadingList ? 'Loading…' : state.selectedClientId ? (showArchived ? 'No archived reports for this client.' : 'No reports have been saved for this client yet.') : 'Select a client in the sidebar.'}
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
          savingDraft={savingDraft}
          onTitleChange={setTitle}
          onPeriodChange={changePeriod}
          onImageChange={(target, files, replaceId) => { void handleImageChange(target, files, replaceId) }}
          onRemoveImage={removeImage}
          onSectionChange={updateSection}
          onAddSection={addCustomSection}
          onRemoveSection={removeCustomSection}
          onClose={closeReportConfig}
          onGenerate={() => { void saveReport('generated') }}
          onSaveDraft={() => { void saveReport('draft') }}
          previewUrl={previewUrl}
          previewStatus={previewStatus}
          previewError={previewError}
          onRefreshPreview={() => { void refreshPreview() }}
        />
      )}
    </div>
  )
}
