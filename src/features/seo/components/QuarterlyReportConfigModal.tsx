import { useEffect, useState } from 'react'
import { ChevronDown, Eye, FileText, ImagePlus, Loader2, Plus, RefreshCw, Save, Trash2, X } from 'lucide-react'
import { formatDateLabel } from '@/features/seo/hooks/useSEODashboardState'
import {
  getComparisonPeriod,
  getMonthRangePeriod,
  getSelectableMonths,
  validateReportPeriod,
  MAX_GBP_IMAGES,
  MAX_CUSTOM_SECTIONS,
  getSectionImageLimit,
  validateCustomSections,
  type GbpReportImage,
  type QuarterlyReportPeriod,
  type ReportSectionState,
} from '@/features/seo/lib/quarterlyReportConfig'

/** Image target: 'gbp' or an SEO action section id. */
export const GBP_IMAGE_TARGET = 'gbp'

interface QuarterlyReportConfigModalProps {
  period: QuarterlyReportPeriod
  title: string
  images: GbpReportImage[]
  sections: ReportSectionState[]
  imageError: { target: string; message: string } | null
  reportError: string
  preparingTarget: string | null
  generating: boolean
  /** True while the draft is being saved (generating is also true then). */
  savingDraft?: boolean
  onTitleChange: (title: string) => void
  onPeriodChange: (period: QuarterlyReportPeriod) => void
  onImageChange: (target: string, files: File[], replaceId?: string) => void
  onRemoveImage: (target: string, id: string) => void
  onSectionChange: (id: string, change: Partial<Pick<ReportSectionState, 'included' | 'text' | 'title'>>) => void
  onAddSection: () => void
  onRemoveSection: (id: string) => void
  onClose: () => void
  onGenerate: () => void
  onSaveDraft: () => void
  /** Object URL of the last preview PDF. */
  previewUrl?: string | null
  /** Current preview step while it is being built. */
  previewStatus?: string | null
  previewError?: string
  onRefreshPreview?: () => void
}

interface ImagePickerProps {
  images: GbpReportImage[]
  max: number
  name: string
  disabled: boolean
  preparing: boolean
  onImageChange: (files: File[], replaceId?: string) => void
  onRemoveImage: (id: string) => void
}

function ImagePicker({ images, max, name, disabled, preparing, onImageChange, onRemoveImage }: ImagePickerProps) {
  return (
    <>
      {images.length > 0 && (
        <div className="mb-3 grid gap-3 sm:grid-cols-2">
          {images.map((image, index) => (
            <div key={image.id} className="overflow-hidden rounded-xl border border-stroke bg-[var(--bg-subtle)] dark:border-strokedark">
              <div className="flex h-40 items-center justify-center p-3">
                <img src={image.dataUrl} alt={`${name} preview ${index + 1}`} className="max-h-full max-w-full object-contain" />
              </div>
              <div className="border-t border-stroke bg-white px-3 py-2.5 dark:border-strokedark dark:bg-boxdark">
                <p title={image.name} className="mb-2 truncate text-xs text-body dark:text-bodydark">{image.name}</p>
                <div className="flex items-center justify-between gap-2">
                  <label className={`rounded-lg border border-stroke px-3 py-1.5 text-xs font-semibold text-[#1A72D9] transition-colors focus-within:ring-2 focus-within:ring-[#1A72D9] dark:border-strokedark ${disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer hover:bg-[var(--bg-subtle)]'}`}>
                    Replace
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      disabled={disabled}
                      className="sr-only"
                      aria-label={`Replace ${name} image ${index + 1}`}
                      onChange={(event) => {
                        onImageChange(Array.from(event.target.files ?? []), image.id)
                        event.currentTarget.value = ''
                      }}
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => onRemoveImage(image.id)}
                    disabled={disabled}
                    className="rounded-lg border border-stroke p-1.5 text-body transition-colors hover:border-danger/40 hover:text-danger disabled:opacity-50 dark:border-strokedark dark:text-bodydark"
                    aria-label={`Remove ${name} image ${index + 1}`}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
      {images.length < max ? (
        <label className={`flex h-32 flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-[#1A72D9]/50 bg-[#1A72D9]/5 px-6 text-center text-[#1A72D9] transition-colors focus-within:ring-2 focus-within:ring-[#1A72D9] ${disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer hover:bg-[#1A72D9]/10'}`}>
          <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-white shadow-sm dark:bg-boxdark">
            {preparing ? <Loader2 className="h-5 w-5 animate-spin" /> : <ImagePlus className="h-5 w-5" />}
          </span>
          <span className="text-sm font-semibold">{preparing ? 'Preparing images…' : images.length ? 'Add more images' : 'Choose images'}</span>
          <span className="text-xs text-body dark:text-bodydark">Select up to {max - images.length} {max - images.length === 1 ? 'file' : 'files'} from your computer</span>
          <input
            type="file"
            multiple
            accept="image/png,image/jpeg,image/webp"
            disabled={disabled}
            className="sr-only"
            aria-label={`Add ${name} images`}
            onChange={(event) => {
              onImageChange(Array.from(event.target.files ?? []))
              event.currentTarget.value = ''
            }}
          />
        </label>
      ) : (
        <p className="text-xs text-body dark:text-bodydark" role="status">All {max} images are ready. You can replace or remove any image before generating.</p>
      )}
    </>
  )
}

export function QuarterlyReportConfigModal({
  period,
  title,
  images,
  sections,
  imageError,
  reportError,
  preparingTarget,
  generating,
  savingDraft = false,
  onTitleChange,
  onPeriodChange,
  onImageChange,
  onRemoveImage,
  onSectionChange,
  onAddSection,
  onRemoveSection,
  onClose,
  onGenerate,
  onSaveDraft,
  previewUrl = null,
  previewStatus = null,
  previewError = '',
  onRefreshPreview,
}: QuarterlyReportConfigModalProps) {
  const imageControlsDisabled = generating || preparingTarget !== null
  const months = getSelectableMonths()
  const [periodMode, setPeriodMode] = useState<'months' | 'custom'>(() => {
    // A saved draft may use custom dates; reopen it in the mode it was built with.
    const monthly = getMonthRangePeriod(period.startDate.slice(0, 7), period.endDate.slice(0, 7))
    return monthly.startDate === period.startDate && monthly.endDate === period.endDate ? 'months' : 'custom'
  })
  const [actionsOpen, setActionsOpen] = useState(false)
  const [fromMonth, setFromMonth] = useState(period.startDate.slice(0, 7))
  const [toMonth, setToMonth] = useState(period.endDate.slice(0, 7))
  const periodError = validateReportPeriod(period)
  const customError = validateCustomSections(sections)
  const customSections = sections.filter(section => section.custom)
  const comparison = periodError ? null : getComparisonPeriod(period)
  const selectMonths = (from: string, to: string) => {
    // Keep the range ordered when one end moves past the other.
    const [start, end] = from <= to ? [from, to] : [to, from]
    setFromMonth(start)
    setToMonth(end)
    onPeriodChange(getMonthRangePeriod(start, end))
  }
  const fieldClass = 'w-full rounded-lg border border-stroke bg-transparent px-3 py-2.5 text-sm text-black outline-none transition-colors focus:border-[#1A72D9] disabled:opacity-60 dark:border-strokedark dark:text-[#E2E5E9] dark:[color-scheme:dark]'
  const errorFor = (target: string) => imageError?.target === target
    ? <p className="mt-2 text-xs text-danger" role="alert">{imageError.message}</p>
    : null
  useEffect(() => {
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = previousOverflow }
  }, [])

  const renderSection = (section: ReportSectionState) => (
    <div key={section.id} className="rounded-xl border border-stroke p-4 dark:border-strokedark">
      {section.custom ? (
        <div className="flex items-center gap-2">
          <input
            value={section.title}
            maxLength={80}
            disabled={generating}
            placeholder="Highlight title, e.g. Ribbon Cutting Event"
            aria-label="Highlight title"
            onChange={(event) => onSectionChange(section.id, { title: event.target.value })}
            className="w-full rounded-lg border border-stroke bg-transparent px-3 py-2 text-sm font-semibold text-black outline-none transition-colors focus:border-[#1A72D9] disabled:opacity-60 dark:border-strokedark dark:text-[#E2E5E9]"
          />
          <button
            type="button"
            onClick={() => onRemoveSection(section.id)}
            disabled={imageControlsDisabled}
            aria-label={`Remove highlight ${section.title || 'without title'}`}
            className="rounded-lg border border-stroke p-2 text-body transition-colors hover:border-danger/40 hover:text-danger disabled:opacity-50 dark:border-strokedark dark:text-bodydark"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      ) : (
      <label className="flex cursor-pointer items-center gap-3">
        <input
          type="checkbox"
          checked={section.included}
          disabled={generating || section.id === 'health-score'}
          onChange={(event) => onSectionChange(section.id, { included: event.target.checked })}
          className="h-4 w-4 accent-[#1A72D9]"
        />
        <span className="text-sm font-semibold text-black dark:text-[#E2E5E9]">{section.title}</span>
        {section.seasonLabel && <span className="rounded-full bg-[var(--bg-subtle)] px-2 py-0.5 text-xs text-body dark:text-bodydark">{section.seasonLabel}</span>}
        {section.images.length > 0 && <span className="ml-auto rounded-full bg-[#1A72D9]/10 px-2 py-0.5 text-xs font-semibold text-[#1A72D9]">{section.images.length}/{getSectionImageLimit(section)}</span>}
      </label>
      )}
      {section.included && (
        <div className="mt-3 space-y-3">
          <textarea
            value={section.text}
            rows={4}
            maxLength={2000}
            disabled={generating}
            aria-label={`${section.title} text`}
            onChange={(event) => onSectionChange(section.id, { text: event.target.value })}
            className="w-full rounded-lg border border-stroke bg-transparent px-3 py-2 text-xs leading-relaxed text-black outline-none transition-colors focus:border-[#1A72D9] disabled:opacity-60 dark:border-strokedark dark:text-[#E2E5E9]"
          />
          <ImagePicker
            images={section.images}
            max={getSectionImageLimit(section)}
            name={section.title}
            disabled={imageControlsDisabled}
            preparing={preparingTarget === section.id}
            onImageChange={(files, replaceId) => onImageChange(section.id, files, replaceId)}
            onRemoveImage={(id) => onRemoveImage(section.id, id)}
          />
          {errorFor(section.id)}
        </div>
      )}
    </div>
  )

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm"
      onKeyDown={(event) => {
        if (event.key === 'Escape') onClose()
      }}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="quarterly-report-config-title"
        className="flex h-[calc(100vh-2rem)] w-full max-w-[1400px] flex-col overflow-hidden rounded-2xl border border-stroke bg-white shadow-2xl dark:border-strokedark dark:bg-boxdark"
      >
        <div className="flex items-center justify-between border-b border-stroke px-6 py-4 dark:border-strokedark">
          <div>
            <h2 id="quarterly-report-config-title" className="text-lg font-semibold text-black dark:text-[#E2E5E9]">
              Configure Quarterly Report
            </h2>
            <p className="mt-0.5 text-xs text-body dark:text-bodydark">Save a draft to continue later, or generate the PDF from the arrow menu.</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={generating}
            aria-label="Close report configuration"
            className="rounded-lg p-2 text-body transition-colors hover:bg-[var(--bg-subtle)] hover:text-black disabled:opacity-50 dark:text-bodydark dark:hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:grid lg:grid-cols-[minmax(0,36rem)_1fr] lg:overflow-hidden">
        <div className="space-y-6 px-6 py-5 lg:overflow-y-auto">
          <div>
            <label htmlFor="quarterly-report-title" className="mb-2 block text-sm font-semibold text-black dark:text-[#E2E5E9]">
              Report Name
            </label>
            <input
              id="quarterly-report-title"
              value={title}
              maxLength={120}
              onChange={(event) => onTitleChange(event.target.value)}
              placeholder="Optional, e.g. September Report"
              autoFocus
              disabled={generating}
              className="w-full rounded-lg border border-stroke bg-transparent px-3 py-2.5 text-sm text-black outline-none transition-colors focus:border-[#1A72D9] disabled:opacity-60 dark:border-strokedark dark:text-[#E2E5E9]"
            />
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between gap-2">
              <p className="text-sm font-semibold text-black dark:text-[#E2E5E9]">Report Period</p>
              <div className="flex rounded-lg border border-stroke p-0.5 text-xs font-semibold dark:border-strokedark" role="group" aria-label="Period type">
                {(['months', 'custom'] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    disabled={generating}
                    aria-pressed={periodMode === mode}
                    onClick={() => {
                      setPeriodMode(mode)
                      if (mode === 'months') selectMonths(fromMonth, toMonth)
                    }}
                    className={`rounded-md px-3 py-1 transition-colors ${periodMode === mode ? 'bg-[#1A72D9] text-white' : 'text-body hover:text-black dark:text-bodydark dark:hover:text-white'}`}
                  >
                    {mode === 'months' ? 'By month' : 'Custom dates'}
                  </button>
                ))}
              </div>
            </div>
            {periodMode === 'months' ? (
              <div className="grid gap-2 sm:grid-cols-2">
                <label className="text-xs text-body dark:text-bodydark">
                  From
                  <select value={fromMonth} disabled={generating} onChange={(event) => selectMonths(event.target.value, toMonth)} className={`mt-1 ${fieldClass}`}>
                    {months.map((month) => <option key={month.value} value={month.value}>{month.label}</option>)}
                  </select>
                </label>
                <label className="text-xs text-body dark:text-bodydark">
                  To
                  <select value={toMonth} disabled={generating} onChange={(event) => selectMonths(fromMonth, event.target.value)} className={`mt-1 ${fieldClass}`}>
                    {months.map((month) => <option key={month.value} value={month.value}>{month.label}</option>)}
                  </select>
                </label>
              </div>
            ) : (
              <div className="grid gap-2 sm:grid-cols-2">
                <label className="text-xs text-body dark:text-bodydark">
                  Start date
                  <input type="date" value={period.startDate} max={period.endDate} disabled={generating} onChange={(event) => onPeriodChange({ ...period, startDate: event.target.value })} className={`mt-1 ${fieldClass}`} />
                </label>
                <label className="text-xs text-body dark:text-bodydark">
                  End date
                  <input type="date" value={period.endDate} min={period.startDate} max={new Date().toISOString().slice(0, 10)} disabled={generating} onChange={(event) => onPeriodChange({ ...period, endDate: event.target.value })} className={`mt-1 ${fieldClass}`} />
                </label>
              </div>
            )}
            {periodError ? (
              <p className="mt-2 text-xs text-danger" role="alert">{periodError}</p>
            ) : (
              <p className="mt-2 text-xs text-body dark:text-bodydark">
                Data range: {formatDateLabel(period.startDate, period.endDate)}
                {comparison && <> · Compared with {formatDateLabel(comparison.startDate, comparison.endDate)}</>}
              </p>
            )}
          </div>

          <div>
            <div className="mb-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-semibold text-black dark:text-[#E2E5E9]">Google Business Profile Images <span className="font-normal text-body dark:text-bodydark">(Optional)</span></p>
                <span className="shrink-0 rounded-full bg-[#1A72D9]/10 px-2 py-0.5 text-xs font-semibold text-[#1A72D9]" aria-live="polite">{images.length}/{MAX_GBP_IMAGES}</span>
              </div>
              <p className="mt-0.5 text-xs text-body dark:text-bodydark">Up to 3 images: PNG, JPG, or WEBP up to 10 MB each. Used only for this generated report.</p>
            </div>

            <ImagePicker
              images={images}
              max={MAX_GBP_IMAGES}
              name="Google Business Profile"
              disabled={imageControlsDisabled}
              preparing={preparingTarget === GBP_IMAGE_TARGET}
              onImageChange={(files, replaceId) => onImageChange(GBP_IMAGE_TARGET, files, replaceId)}
              onRemoveImage={(id) => onRemoveImage(GBP_IMAGE_TARGET, id)}
            />
            {errorFor(GBP_IMAGE_TARGET)}
          </div>

          <div>
            <p className="text-sm font-semibold text-black dark:text-[#E2E5E9]">SEO Actions</p>
            <p className="mt-0.5 text-xs text-body dark:text-bodydark">Standard pages from the official template. The text is pre-filled; edit it only if this report needs something different. Up to 6 images each (12 for Google Posts, 2 for Site Speed: mobile and desktop).</p>
            <div className="mt-3 space-y-3">
              {sections.filter(section => !section.seasonLabel && !section.custom).map(renderSection)}
            </div>
            <p className="mt-5 text-sm font-semibold text-black dark:text-[#E2E5E9]">Quarterly Focus</p>
            <p className="mt-0.5 text-xs text-body dark:text-bodydark">Seasonal audits. They are pre-selected when the report period falls in their season.</p>
            <div className="mt-3 space-y-3">
              {sections.filter(section => section.seasonLabel).map(renderSection)}
            </div>
            <p className="mt-5 text-sm font-semibold text-black dark:text-[#E2E5E9]">Highlights</p>
            <p className="mt-0.5 text-xs text-body dark:text-bodydark">Up to {MAX_CUSTOM_SECTIONS} highlights of the period, each with a title, a description and 2 to 4 photos.</p>
            {customSections.length > 0 && <div className="mt-3 space-y-3">{customSections.map(renderSection)}</div>}
            {customError && <p className="mt-2 text-xs text-danger" role="alert">{customError}</p>}
            {customSections.length < MAX_CUSTOM_SECTIONS && (
              <button
                type="button"
                onClick={onAddSection}
                disabled={generating}
                className="mt-3 flex items-center gap-2 rounded-lg border border-dashed border-[#1A72D9]/50 px-4 py-2 text-sm font-semibold text-[#1A72D9] transition-colors hover:bg-[#1A72D9]/5 disabled:opacity-50"
              >
                <Plus className="h-4 w-4" /> Add highlight
              </button>
            )}
          </div>

          {reportError && (
            <div className="rounded-lg border border-danger/20 bg-danger/5 px-4 py-3 text-sm text-danger">{reportError}</div>
          )}
        </div>

        <section aria-label="Report preview" className="flex min-h-[70vh] flex-col border-t border-stroke bg-[var(--bg-subtle)] dark:border-strokedark lg:min-h-0 lg:border-l lg:border-t-0">
          <div className="flex items-center justify-between gap-3 border-b border-stroke px-5 py-3 dark:border-strokedark">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-black dark:text-[#E2E5E9]">Preview</p>
              <p className="truncate text-xs text-body dark:text-bodydark" role="status">
                {previewStatus ?? (previewUrl ? 'Refresh after your changes to see them in the PDF.' : 'Build the PDF here to review every page before saving.')}
              </p>
            </div>
            <button
              type="button"
              onClick={onRefreshPreview}
              disabled={!onRefreshPreview || previewStatus !== null || generating || preparingTarget !== null || periodError !== null}
              className="flex shrink-0 items-center gap-2 rounded-lg border border-[#1A72D9]/40 px-3 py-2 text-sm font-semibold text-[#1A72D9] transition-colors hover:bg-[#1A72D9]/5 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {previewStatus ? <Loader2 className="h-4 w-4 animate-spin" /> : previewUrl ? <RefreshCw className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              {previewUrl ? 'Refresh preview' : 'Preview report'}
            </button>
          </div>
          {previewError && <p className="mx-5 mt-3 rounded-lg border border-danger/20 bg-danger/5 px-3 py-2 text-xs text-danger" role="alert">{previewError}</p>}
          {previewUrl ? (
            <iframe title="Report preview" src={previewUrl} className="min-h-0 w-full flex-1 bg-white" />
          ) : (
            <div className="flex flex-1 items-center justify-center p-8 text-center text-sm text-body dark:text-bodydark">
              {previewStatus ? <Loader2 className="h-6 w-6 animate-spin text-[#1A72D9]" /> : 'No preview yet.'}
            </div>
          )}
        </section>
        </div>

        <div className="flex justify-end gap-3 border-t border-stroke px-6 py-4 dark:border-strokedark">
          <button
            type="button"
            onClick={onClose}
            disabled={generating}
            className="rounded-lg border border-stroke px-4 py-2 text-sm font-semibold text-body transition-colors hover:bg-[var(--bg-subtle)] disabled:opacity-50 dark:border-strokedark dark:text-bodydark"
          >
            Cancel
          </button>
          <div className="relative flex">
            <button
              type="button"
              onClick={onSaveDraft}
              disabled={generating || preparingTarget !== null || periodError !== null}
              className="flex items-center gap-2 rounded-l-lg bg-[#1A72D9] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#1A72D9]/90 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {generating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              {generating ? (savingDraft ? 'Saving draft…' : 'Generating report…') : 'Save as draft'}
            </button>
            <button
              type="button"
              onClick={() => setActionsOpen(open => !open)}
              disabled={generating || preparingTarget !== null}
              aria-label="More save options"
              aria-expanded={actionsOpen}
              className="rounded-r-lg border-l border-white/30 bg-[#1A72D9] px-2 py-2 text-white transition-colors hover:bg-[#1A72D9]/90 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <ChevronDown className="h-4 w-4" />
            </button>
            {actionsOpen && (
              <div className="absolute bottom-full right-0 mb-2 w-48 overflow-hidden rounded-lg border border-stroke bg-white shadow-lg dark:border-strokedark dark:bg-boxdark">
                <button
                  type="button"
                  onClick={() => { setActionsOpen(false); onGenerate() }}
                  disabled={periodError !== null || customError !== null}
                  className="flex w-full items-center gap-2 px-4 py-2.5 text-left text-sm font-semibold text-black transition-colors hover:bg-[var(--bg-subtle)] disabled:cursor-not-allowed disabled:opacity-50 dark:text-[#E2E5E9]"
                >
                  <FileText className="h-4 w-4" />
                  Generate report
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
