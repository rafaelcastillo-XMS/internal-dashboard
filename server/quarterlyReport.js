/**
 * server/quarterlyReport.js
 * Data for the client-facing SEO quarterly report: GSC totals, keywords and
 * devices (current vs. previous period), GA4 active users and events, and the
 * site's public sitemap. Reuses the OAuth token and GA4 helper from gbpReport.js.
 */

import { getAccessToken, ga4Report, fmtK, pctDelta } from "./gbpReport.js"

async function gscQuery(site, body) {
  const token = await getAccessToken()
  const res = await fetch(
    `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(site)}/searchAnalytics/query`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ dataState: "final", ...body }),
    }
  )
  const data = await res.json()
  if (!res.ok) throw new Error(data?.error?.message ?? `GSC HTTP ${res.status}`)
  return data.rows ?? []
}

function summarize(rows) {
  const clicks = rows.reduce((s, r) => s + r.clicks, 0)
  const impressions = rows.reduce((s, r) => s + r.impressions, 0)
  const position = impressions > 0 ? rows.reduce((s, r) => s + r.position * r.impressions, 0) / impressions : 0
  return { clicks, impressions, ctr: impressions > 0 ? (clicks / impressions) * 100 : 0, position }
}

async function gscTotals(site, startDate, endDate, prevStart, prevEnd) {
  const [curRows, prevRows] = await Promise.all([
    gscQuery(site, { startDate, endDate, dimensions: ["date"], rowLimit: 500 }),
    gscQuery(site, { startDate: prevStart, endDate: prevEnd, dimensions: ["date"], rowLimit: 500 }),
  ])
  const cur = summarize(curRows)
  const prev = summarize(prevRows)
  const sorted = [...curRows].sort((a, b) => a.keys[0].localeCompare(b.keys[0]))
  const step = Math.max(1, Math.floor(sorted.length / 12))
  const sampled = sorted.filter((_, i) => i % step === 0)

  return {
    clicks: fmtK(cur.clicks), impressions: fmtK(cur.impressions),
    ctr: `${cur.ctr.toFixed(1)}%`, position: cur.position.toFixed(1),
    prevClicks: fmtK(prev.clicks), prevImpressions: fmtK(prev.impressions),
    clicksDelta: pctDelta(cur.clicks, prev.clicks),
    impressionsDelta: pctDelta(cur.impressions, prev.impressions),
    positionDelta: Math.round((prev.position - cur.position) * 10) / 10, // positive = improved (lower is better)
    labels: sampled.map((r) => { const d = new Date(r.keys[0]); return `${d.getUTCMonth() + 1}/${d.getUTCDate()}` }),
    series: sampled.map((r) => r.clicks),
  }
}

async function keywordComparison(site, startDate, endDate, prevStart, prevEnd) {
  const [curRows, prevRows] = await Promise.all([
    gscQuery(site, { startDate, endDate, dimensions: ["query"], rowLimit: 20 }),
    gscQuery(site, { startDate: prevStart, endDate: prevEnd, dimensions: ["query"], rowLimit: 500 }),
  ])
  const prevMap = new Map(prevRows.map((r) => [r.keys[0], r]))
  const top = curRows.map((r) => {
    const prev = prevMap.get(r.keys[0])
    return {
      term: r.keys[0],
      clicks: r.clicks,
      position: Math.round(r.position * 10) / 10,
      prevPosition: prev ? Math.round(prev.position * 10) / 10 : null,
      isNew: !prev,
    }
  })
  return {
    top: top.slice(0, 12),
    newTerms: top.filter((k) => k.isNew).slice(0, 8).map((k) => k.term),
    newCount: top.filter((k) => k.isNew).length,
  }
}

async function deviceBreakdown(site, startDate, endDate) {
  const rows = await gscQuery(site, { startDate, endDate, dimensions: ["device"], rowLimit: 10 })
  const total = rows.reduce((s, r) => s + r.clicks, 0)
  return rows
    .sort((a, b) => b.clicks - a.clicks)
    .map((r) => ({ device: r.keys[0], clicks: r.clicks, pct: total > 0 ? Math.round((r.clicks / total) * 100) : 0 }))
}

const num = (row, i) => parseFloat(row?.metricValues?.[i]?.value ?? "0")

/** GA4 active users summary, daily trend and top events for the report period. */
async function ga4Engagement(propertyId, startDate, endDate) {
  const range = { dateRanges: [{ startDate, endDate }] }
  const [summary, daily, events] = await Promise.all([
    ga4Report(propertyId, { ...range, metrics: ["activeUsers", "newUsers", "engagementRate", "screenPageViewsPerUser", "userEngagementDuration"].map((name) => ({ name })) }),
    ga4Report(propertyId, { ...range, dimensions: [{ name: "date" }], metrics: [{ name: "activeUsers" }], orderBys: [{ dimension: { dimensionName: "date" } }], limit: 400 }),
    ga4Report(propertyId, { ...range, dimensions: [{ name: "eventName" }], metrics: [{ name: "eventCount" }, { name: "totalUsers" }], orderBys: [{ metric: { metricName: "eventCount" }, desc: true }], limit: 8 }),
  ])
  const row = summary.rows?.[0]
  const activeUsers = num(row, 0)
  const days = daily.rows ?? []
  const step = Math.max(1, Math.floor(days.length / 12))
  const sampled = days.filter((_, i) => i % step === 0)
  const seconds = activeUsers > 0 ? Math.round(num(row, 4) / activeUsers) : 0
  return {
    activeUsers: fmtK(activeUsers),
    newUsers: fmtK(num(row, 1)),
    engagementRate: `${(num(row, 2) * 100).toFixed(0)}%`,
    pagesPerUser: num(row, 3).toFixed(1),
    engagementTime: `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`, // m:ss, like GA4
    labels: sampled.map((r) => { const d = r.dimensionValues[0].value; return `${Number(d.slice(4, 6))}/${Number(d.slice(6, 8))}` }),
    series: sampled.map((r) => num(r, 0)),
    events: (events.rows ?? []).map((r) => ({ name: r.dimensionValues[0].value, count: num(r, 0), users: num(r, 1) })),
  }
}

const MAX_SITEMAP_URLS = 500

/** Only public hostnames: the domain comes from a request parameter, so never fetch IPs or internal names. */
function isPublicHost(host) {
  return /^(?=.{4,253}$)([a-z0-9-]+\.)+[a-z]{2,}$/i.test(host) && !/^(\d+\.){3}\d+$/.test(host) && !/(^|\.)(localhost|local|internal)$/i.test(host)
}

async function fetchText(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(8000), redirect: "follow", headers: { "User-Agent": "SEO-Report-Bot" } })
  if (!res.ok) return null
  const text = await res.text()
  return text.length > 5_000_000 ? null : text
}

const locs = (xml) => [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((m) => m[1].replace(/&amp;/g, "&"))

/** Page URLs from the site's sitemap; follows one level of sitemap index on the same site. */
async function sitemapUrls(domain) {
  const host = domain.replace(/^www\./, "").split("/")[0].toLowerCase()
  if (!isPublicHost(host)) return null
  const sameSite = (url) => { try { const u = new URL(url); return u.protocol === "https:" && (u.hostname === host || u.hostname.endsWith(`.${host}`)) } catch { return false } }
  for (const path of ["/sitemap.xml", "/sitemap_index.xml", "/wp-sitemap.xml"]) {
    const url = `https://${domain.split("/")[0]}${path}`
    const xml = await fetchText(url).catch(() => null)
    if (!xml || !/<(urlset|sitemapindex)/i.test(xml)) continue
    let urls = locs(xml)
    if (/<sitemapindex/i.test(xml)) {
      const children = urls.filter(sameSite).slice(0, 15)
      const nested = await Promise.all(children.map((child) => fetchText(child).then((x) => (x ? locs(x) : [])).catch(() => [])))
      urls = nested.flat()
    }
    urls = [...new Set(urls.filter(sameSite))]
    return { url, total: urls.length, urls: urls.slice(0, MAX_SITEMAP_URLS) }
  }
  return null
}

export async function getQuarterlyReportData({ site, ga4, startDate, endDate }) {
  if (!site || !startDate || !endDate) throw new Error("site, startDate and endDate are required")

  const days = Math.round((new Date(endDate) - new Date(startDate)) / 86400000) + 1
  const prevEnd = new Date(new Date(startDate).getTime() - 86400000).toISOString().slice(0, 10)
  const prevStart = new Date(new Date(prevEnd).getTime() - (days - 1) * 86400000).toISOString().slice(0, 10)
  const domain = site.replace(/^sc-domain:/, "").replace(/^https?:\/\//, "")

  const [totals, keywords, devices, analytics, sitemap] = await Promise.all([
    gscTotals(site, startDate, endDate, prevStart, prevEnd),
    keywordComparison(site, startDate, endDate, prevStart, prevEnd),
    deviceBreakdown(site, startDate, endDate),
    // Optional sections: a GA4 or sitemap failure must not block the report.
    ga4 ? ga4Engagement(ga4, startDate, endDate).catch((err) => { console.error("[quarterly-report/ga4]", err.message); return null }) : Promise.resolve(null),
    sitemapUrls(domain).catch(() => null),
  ])

  return {
    period: { startDate, endDate, prevStart, prevEnd },
    domain,
    totals, keywords, devices, analytics, sitemap,
  }
}
