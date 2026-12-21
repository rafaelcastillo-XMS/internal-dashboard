import { useEffect, useRef, useState } from 'react'
import DOMPurify from 'dompurify'
import { marked } from 'marked'
import { supabase } from '@/lib/supabase'
import { rowKey, SECTIONS } from '../lib/initialAnalysisChecklist'
import { downloadElementAsPdf } from '../lib/reviewPdf'

type Version = { id: number; title: string; seo_initial_audit_items: { count: number }[] }
type Entry = {
  section: string
  item: string
  analysis_version_id: number
  status: string | null
  comments: string | null
}
type Review = { review: string; images: number; pdfs?: number; omitted: number }
const panel = 'rounded-xl border border-stroke bg-white p-5 dark:border-strokedark dark:bg-boxdark'
const button = 'rounded-lg bg-[#1A72D9] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50'
const labels: Record<string, string> = { pass: 'OK', fail: 'Issue', na: 'N/A' }
// The model answers in Markdown (headings, bold, tables, lists); render it instead of showing raw syntax.
const reviewStyles = [
  'text-sm leading-relaxed text-black dark:text-bodydark',
  '[&_h1]:mb-3 [&_h1]:text-xl [&_h1]:font-bold [&_h1]:text-black dark:[&_h1]:text-white',
  '[&_h2]:mb-3 [&_h2]:mt-8 [&_h2]:border-b [&_h2]:border-stroke [&_h2]:pb-2 [&_h2]:text-lg [&_h2]:font-semibold [&_h2]:text-[#1A72D9] dark:[&_h2]:border-strokedark',
  '[&_h3]:mb-2 [&_h3]:mt-6 [&_h3]:font-semibold',
  '[&_p]:my-3 [&_strong]:font-semibold [&_strong]:text-black dark:[&_strong]:text-white',
  '[&_ul]:my-3 [&_ul]:list-disc [&_ul]:space-y-3 [&_ul]:pl-6 [&_ol]:my-3 [&_ol]:list-decimal [&_ol]:space-y-3 [&_ol]:pl-6',
  '[&_code]:rounded [&_code]:bg-gray-100 [&_code]:px-1 [&_code]:text-xs dark:[&_code]:bg-meta-4',
  '[&_table]:my-4 [&_table]:w-full [&_table]:border-collapse [&_table]:text-xs',
  '[&_th]:border [&_th]:border-stroke [&_th]:bg-gray-50 [&_th]:p-2 [&_th]:text-left [&_th]:font-semibold dark:[&_th]:border-strokedark dark:[&_th]:bg-meta-4',
  '[&_td]:border [&_td]:border-stroke [&_td]:p-2 [&_td]:align-top dark:[&_td]:border-strokedark',
].join(' ')

function checklistChange(before?: string | null, after?: string | null) {
  if (before === 'fail' && after === 'pass') return 'Improved'
  if (before === 'pass' && after === 'fail') return 'Regressed'
  if (before === 'fail' && after === 'fail') return 'Still an issue'
  if (before === 'pass' && after === 'pass') return 'Still OK'
  return 'Insufficient data'
}

function ComparisonResult({ client, baseline, followup }: { client: string; baseline: Version; followup: Version }) {
  const [entries, setEntries] = useState<Entry[] | null>(null)
  const [error, setError] = useState('')
  const [review, setReview] = useState<Review | null>(null)
  const [busy, setBusy] = useState(false)
  const [filter, setFilter] = useState('All items')
  const [exporting, setExporting] = useState(false)
  const reviewRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let active = true
    supabase.from('seo_initial_audit_items').select('section,item,analysis_version_id,status,comments')
      .eq('client', client).in('analysis_version_id', [baseline.id, followup.id]).order('id')
      .then(({ data, error }) => {
        if (!active) return
        if (error) setError(error.message)
        else setEntries(data ?? [])
      })
    return () => { active = false }
  }, [client, baseline.id, followup.id])

  async function analyze() {
    setError('')
    setBusy(true)
    try {
      const { data } = await supabase.auth.getSession()
      if (!data.session) throw new Error('Sign in to analyze evidence.')
      const response = await fetch('/api/ai/initial-analysis-review', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + data.session.access_token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ client, baseline: baseline.id, followup: followup.id }),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Unable to review evidence.')
      setReview(result)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to review evidence.')
    } finally {
      setBusy(false)
    }
  }

  async function downloadPdf() {
    if (!reviewRef.current) return
    setError('')
    setExporting(true)
    try {
      await downloadElementAsPdf(reviewRef.current,
        `evidence-review-${client}-${baseline.title}-vs-${followup.title}.pdf`.replace(/[^\w.-]+/g, '-'))
    } catch {
      setError('Could not create the PDF.')
    } finally {
      setExporting(false)
    }
  }

  const pairs = new Map<string, { before?: Entry; after?: Entry }>()
  for (const entry of entries ?? []) {
    const key = rowKey(entry.section, entry.item)
    const pair = pairs.get(key) ?? {}
    if (entry.analysis_version_id === baseline.id) pair.before = entry
    else pair.after = entry
    pairs.set(key, pair)
  }

  const comparisons = Array.from(pairs, ([key, { before, after }]) => ({
    key, before, after, change: checklistChange(before?.status, after?.status),
  }))
  const filters = ['All items', 'Improved', 'Regressed', 'Still an issue', 'Still OK', 'Insufficient data']
  const visible = comparisons.filter(row => filter === 'All items' || row.change === filter)

  return <section className={panel} aria-live="polite">
    {error && <p role="alert" className="mb-3 text-red-600">{error}</p>}
    {!entries && !error && <p>Loading checklist…</p>}
    {entries && <>
      <h2 className="text-lg font-semibold">{baseline.title} → {followup.title}</h2>
      {pairs.size > 0 && <div className="my-3 flex flex-wrap gap-2" role="group" aria-label="Filter by checklist change">
        {filters.map(label => {
          const count = label === 'All items' ? pairs.size : comparisons.filter(row => row.change === label).length
          return <button key={label} type="button" aria-pressed={filter === label} disabled={!count}
            className="rounded-lg border px-3 py-1 text-sm aria-pressed:bg-[#1A72D9] aria-pressed:text-white disabled:opacity-50"
            onClick={() => setFilter(label)}>{label} ({count})</button>
        })}
      </div>}
      <div className="my-4 overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead><tr>{['Checklist item', baseline.title, followup.title, 'Change'].map((title, i) =>
            <th key={i} className="px-3 py-2">{title}</th>)}</tr></thead>
          <tbody>{visible.map(({ key, before, after, change }) => {
            const entry = (after ?? before)!
            const section = SECTIONS.find(s => s.key === entry.section)
            return <tr key={key} className="border-t border-stroke align-top dark:border-strokedark">
              <th className="px-3 py-3"><small className="block font-normal text-body">{section?.title ?? entry.section}</small>{entry.item}</th>
              {[before, after].map((row, i) => <td key={i} className="min-w-32 px-3 py-3">
                {labels[row?.status ?? ''] ?? 'Unassessed'}
                {row?.comments && <p className="mt-1 whitespace-pre-wrap text-xs text-body dark:text-bodydark">{row.comments}</p>}
              </td>)}
              <td className="px-3 py-3 font-medium">{change}</td>
            </tr>
          })}</tbody>
        </table>
      </div>
      {pairs.size === 0 && <p>No saved checklist entries in these analyses.</p>}
      {review ? <div className="border-t pt-4">
        <div ref={reviewRef} className="bg-white p-2 dark:bg-boxdark">
        <h3 className="font-semibold">Evidence review</h3>
        <p className="my-2 text-xs">{review.images} images · {review.pdfs ?? 0} PDFs · {review.omitted} attachments skipped</p>
        <div className={'overflow-x-auto ' + reviewStyles}
          dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(marked.parse(review.review, { async: false })) }} />
        </div>
        <button className={button + ' mt-4'} onClick={downloadPdf} disabled={exporting}>
          {exporting ? 'Creating PDF…' : 'Download PDF'}
        </button>
      </div> : <button className={button} onClick={analyze} disabled={busy || !pairs.size}>
        {busy ? 'Analyzing evidence…' : 'Analyze comments, images and PDFs with OpenAI'}
      </button>}
    </>}
  </section>
}

export function InitialComparison({ client }: { client: string }) {
  const [versions, setVersions] = useState<Version[] | null>(null)
  const [error, setError] = useState('')
  const [baseline, setBaseline] = useState('')
  const [followup, setFollowup] = useState('')
  const [show, setShow] = useState(false)
  useEffect(() => {
    if (!client) return
    let active = true
    supabase.from('seo_initial_analysis_versions').select('id,title,seo_initial_audit_items(count)')
      .eq('client', client).order('position').then(({ data, error }) => {
        if (!active) return
        if (error) setError(error.message)
        else setVersions(data ?? [])
      })
    return () => { active = false }
  }, [client])

  const first = versions?.find(v => String(v.id) === baseline)
  const second = versions?.find(v => String(v.id) === followup)
  function picker(title: string, value: string, other: string, update: (id: string) => void) {
    return <label className="flex flex-1 flex-col gap-2 text-sm font-semibold">{title}
      <select className="rounded-lg border border-stroke bg-transparent p-2 dark:border-strokedark dark:bg-boxdark" value={value}
        onChange={event => { update(event.target.value); setShow(false) }}>
        <option value="">Select a saved analysis</option>
        {versions?.map(v => <option key={v.id} value={v.id} disabled={String(v.id) === other || !v.seo_initial_audit_items[0]?.count}>
          {v.title} · {v.seo_initial_audit_items[0]?.count ?? 0} entries
        </option>)}
      </select>
    </label>
  }
  return <div className="space-y-4">
    <div className={panel}>
      {!client ? <p>Select a client to compare saved analyses.</p> : error ? <p role="alert">{error}</p> :
        !versions ? <p>Loading saved analyses…</p> : <>
          <div className="mb-4 flex flex-col gap-4 sm:flex-row">
            {picker('Baseline analysis', baseline, followup, setBaseline)}
            {picker('Follow-up analysis', followup, baseline, setFollowup)}
          </div>
          {versions.filter(v => v.seo_initial_audit_items[0]?.count).length < 2 &&
            <p className="mb-3 text-sm">Save checklist entries in at least two Initial Analysis periods to compare them.</p>}
          <button className={button} disabled={!first || !second || show} onClick={() => setShow(true)}>Compare analyses</button>
        </>}
    </div>
    {show && first && second && <ComparisonResult key={baseline + '-' + followup} client={client} baseline={first} followup={second} />}
  </div>
}
