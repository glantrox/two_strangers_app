export const components = {
  layout: 'Chat layout', start: 'Start', verification: 'Verification',
  input: 'Message input', send: 'Send', next: 'Skip / Next', messages: 'Messages',
  country: 'Country', typing: 'Typing indicator', retry: 'Retry',
}
export const methods = {
  known: 'Recognized', label: 'Adapted · label', structure: 'Adapted · structure',
  previous: 'Adapted · prior match', recovering: 'Recovering', ambiguous: 'Ambiguous',
  unavailable: 'Unavailable',
}
export type Component = keyof typeof components
export type Method = keyof typeof methods
export type Compatibility = Partial<Record<Component, Method>>
export const reasons = {
  layout: 'Chat layout unavailable', timeout: 'Website did not respond', response: 'Unexpected website response',
  reconnect: 'Website reconnecting', startup: 'Start failed', close: 'Could not close session',
  connection: 'Connection interrupted', controls: 'Chat controls unavailable',
}
export type Incident = {
  reason: keyof typeof reasons
  affected: Component[]
  attempts: number
  outcome: 'checking' | 'recovered' | 'failed' | 'cancelled'
}
export type Report = { incident?: Incident, at: number, results: Compatibility, source: 'session' | 'landing' }
export const keys = Object.keys(components) as Component[]
export function blocked(results: Compatibility | undefined, ...names: Component[]) {
  return names.some(name => ['recovering', 'ambiguous', 'unavailable'].includes(results?.[name] ?? ''))
}
export function summary(report?: Report) {
  if (!report) return 'Not checked'
  if (report.incident?.outcome === 'failed') return 'Session failed'
  if (report.incident?.outcome === 'checking') return 'Checking'
  const r = report.results
  if (blocked(r, 'layout', 'start', 'verification')) return 'Incompatible'
  if (blocked(r, ...keys)) return 'Limited'
  if (report.incident?.outcome === 'recovered') return 'Recovered'
  if (!r.layout) return r.start ? 'Start detected' : 'Checking'
  return Object.values(r).some(m => m !== 'known') ? 'Adapted' : 'Compatible'
}

// Explicit allowlist for the clipboard. No DOM, error text or session data.
export function diagnostics(report: Report, site: string) {
  const results: Compatibility = {}
  for (const name of keys) {
    const method = report.results[name]
    if (method && Object.hasOwn(methods, method)) results[name] = method
  }
  const issue = report.incident
  const incident = issue && Object.hasOwn(reasons, issue.reason) &&
    ['checking', 'recovered', 'failed', 'cancelled'].includes(issue.outcome) &&
    Number.isSafeInteger(issue.attempts) && issue.attempts >= 0
    ? { reason: issue.reason, affected: keys.filter(k => issue.affected.includes(k)),
        attempts: issue.attempts, outcome: issue.outcome } : undefined
  return JSON.stringify({ origin: new URL(site).origin, checked: new Date(report.at).toISOString(),
    source: report.source, results, incident }, null, 2)
}
