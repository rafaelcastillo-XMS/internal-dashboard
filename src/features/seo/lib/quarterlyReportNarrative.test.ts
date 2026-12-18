import { describe, expect, it } from 'vitest'
import {
  describeClicksTrend,
} from './quarterlyReportNarrative'

describe('quarterly report client-facing narrative', () => {
  it('keeps positive results direct and frames declines as transparent opportunities', () => {
    expect(describeClicksTrend(12)).toBe('an increase of 12%')
    expect(describeClicksTrend(-12)).toContain('change of -12%')
    expect(describeClicksTrend(-12)).toContain('opportunity')
  })
})
