import type { Snapshot } from './session'

export function dayKey(d = new Date()) {
  return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate()
}
export function empty(day = dayKey()) {
  return { day, matches: 0, chats: 0, duration: 0, longest: 0, sent: 0, received: 0,
    search: 0, skips: 0, countries: {} as Record<string, number> }
}
export type Totals = ReturnType<typeof empty>

export function combine(rows: Totals[]) {
  const sum = empty()
  for (const row of rows) {
    for (const key of ['matches','chats','duration','sent','received','search','skips'] as const) sum[key] += row[key]
    sum.longest = Math.max(sum.longest, row.longest)
    for (const [code,n] of Object.entries(row.countries)) sum.countries[code] = (sum.countries[code] || 0) + n
  }
  return sum
}

// An epoch is unique only within one site view. Never retain message bodies.
export class Activity {
  private searchStart?: number
  private skipped = 0
  private match?: { epoch: number, start: number, paid: number, last: number, counted: boolean, country: boolean, day: number, ended: boolean }
  private write: (t: Totals) => void
  constructor(write: (t: Totals) => void) { this.write = write }

  private accrue(t: Totals, now: number) {
    const m = this.match
    if (!m || !m.counted || m.ended) return
    const elapsed = Math.max(0, Math.round(now - m.start))
    t.duration = elapsed - m.paid
    m.paid = elapsed
    if (t.duration) t.longest = elapsed
  }
  tick(now = performance.now()) {
    if (!this.match) return
    const t = empty(this.match.day)
    this.accrue(t, now)
    if (t.duration) this.write(t)
  }
  finish(now = performance.now()) {
    this.tick(now)
    this.match = undefined
    this.searchStart = undefined
    this.skipped = 0
  }
  // Start a clean measurement boundary after a reset or a privacy change.
  baseline(s: Snapshot) {
    this.match = undefined
    this.skipped = s.skipped
    this.searchStart = s.phase === 'searching' ? performance.now() : undefined
    if (s.phase === 'live' || s.phase === 'ended') {
      this.match = { epoch: s.epoch, start: performance.now(), paid: 0, last: s.messages.at(-1)?.id ?? 0,
        counted: false, country: true, day: dayKey(), ended: s.phase === 'ended' }
    }
  }
  observe(s: Snapshot, now = performance.now()) {
    if (s.phase !== 'live' && s.phase !== 'ended') {
      this.tick(now)
      this.match = undefined
      if (s.phase === 'searching' || s.phase === 'paused') {
        this.searchStart ??= now
        if (s.skipped > this.skipped) this.write({ ...empty(), skips: s.skipped - this.skipped })
        this.skipped = s.skipped
        if (s.phase === 'searching') return
      }
      this.finish(now)
      return
    }
    const t = empty(this.match?.day)
    if (s.epoch !== this.match?.epoch) {
      this.tick(now)
      t.day = dayKey()
      t.matches++
      t.search = Math.max(0, Math.round(now - (this.searchStart ?? now)))
      this.searchStart = undefined
      this.skipped = 0
      this.match = { epoch: s.epoch, start: now, paid: 0, last: 0, counted: false, country: false, day: t.day, ended: false }
    }
    const m = this.match
    const flag = s.country?.match(/^\p{Regional_Indicator}{2}/u)?.[0]
    if (!m.country && flag) {
      t.countries[Array.from(flag,c => String.fromCharCode(c.codePointAt(0)! - 127397)).join('')] = 1
      m.country = true
    }
    for (let i = s.messages.length - 1; i >= 0 && s.messages[i].id > m.last; i--) {
      if (s.messages[i].mine) t.sent++
      else t.received++
    }
    if (t.sent || t.received) {
      m.last = s.messages.at(-1)!.id
      if (!m.counted) { m.counted = true; t.chats++ }
    }
    if (s.phase === 'ended' || t.sent || t.received) this.accrue(t, now)
    if (s.phase === 'ended') m.ended = true
    if (t.matches || t.sent || t.received || t.duration || Object.keys(t.countries).length) this.write(t)
  }
}
