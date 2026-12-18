export function describeClicksTrend(delta: number) {
  if (delta > 0) return `an increase of ${delta}%`
  if (delta < 0) return `a change of ${delta}%, highlighting an opportunity to strengthen qualified organic reach`
  return 'a stable result'
}
