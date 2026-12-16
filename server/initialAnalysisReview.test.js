import { afterEach, expect, it, vi } from 'vitest'
import { reviewInitialAnalyses } from './initialAnalysisReview.js'

const input = { client: 'Example', baseline: 8, followup: 2 }
const run = (body = input) => reviewInitialAnalyses(body, 'Bearer demo', 'https://demo.supabase.co', 'test-key')
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs() })

it('rejects a repeated version before reading evidence', async () => {
  await expect(run({ ...input, followup: 8 })).rejects.toMatchObject({ statusCode: 400 })
})

it('reads the chosen pair under the session and sends images in baseline to follow-up order', async () => {
  vi.stubEnv('OPENAI_API_KEY', 'mock')
  const versions = [{ id: 2, title: 'Follow-up' }, { id: 8, title: 'Base' }]
  const rows = versions.map(({ id }) => ({
    analysis_version_id: id, section: 'tech', item: 'Speed', status: id === 8 ? 'fail' : 'pass',
    evidence: [{ path: 'Example/' + id + '/speed.png' }, { path: 'Example/' + id + '/report.PDF', name: 'SEO report.pdf' }, { path: 'Example/notes.txt' }],
  }))
  let payload
  vi.stubGlobal('fetch', vi.fn(async (inputUrl, options) => {
    const url = new URL(inputUrl)
    if (url.hostname === 'api.openai.com') {
      payload = JSON.parse(options.body)
      return Response.json({ status: 'completed', output: [{ content: [{ type: 'output_text', text: 'Review' }] }] })
    }
    expect(new Headers(options.headers).get('authorization')).toBe('Bearer demo')
    if (url.pathname.includes('/auth/')) return Response.json({ id: 'example-user' })
    if (url.pathname.includes('/storage/')) return Response.json({ signedURL: url.pathname + '?token=demo' })
    expect(url.searchParams.get('client')).toBe('eq.Example')
    if (url.pathname.endsWith('versions')) {
      expect(url.searchParams.get('id')).toBe('in.(8,2)')
      return Response.json(versions)
    }
    expect(url.searchParams.get('analysis_version_id')).toBe('in.(8,2)')
    return Response.json(rows)
  }))
  await expect(run()).resolves.toEqual({ review: 'Review', images: 2, pdfs: 2, omitted: 2 })
  const pdfs = payload.input[0].content.filter(part => part.type === 'input_file')
  expect(pdfs.map(part => new URL(part.file_url).pathname)).toEqual([
    expect.stringContaining('/8/report.PDF'), expect.stringContaining('/2/report.PDF'),
  ])
  const images = payload.input[0].content.filter(part => part.type === 'input_image')
  expect(images.every(part => part.detail === 'high')).toBe(true)
  expect(images[0].image_url).toContain('/8/speed.png')
  expect(images[1].image_url).toContain('/2/speed.png')
})
