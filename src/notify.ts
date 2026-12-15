import type { Snapshot } from './session'

// Detects chat events worth a system notification and combines message bursts.
// Whether the window is in front is decided natively, so this stays pure and testable.

export type Alert = { title: string, body: string, count: number, sound: 'match' | 'default' | null, attention: boolean }
export type Prefs = { enabled: boolean, previews: boolean }

export const BURST_MS = 5000
const PREVIEW_LIMIT = 120

export class Notifier {
  private pending = 0
  private latest = ''
  private where = ''
  private sentAt = -Infinity
  private timer?: ReturnType<typeof setTimeout>
  private send: (alert: Alert) => void
  private prefs: () => Prefs
  private target: () => string
  private now: () => number
  private later: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>
  private cancel: (timer: ReturnType<typeof setTimeout>) => void

  constructor(
    send: (alert: Alert) => void,
    prefs: () => Prefs,
    // The selected country filter name, or '' for any country.
    target: () => string,
    now = () => Date.now(),
    later: (fn: () => void, ms: number) => ReturnType<typeof setTimeout> = (fn, ms) => setTimeout(fn, ms),
    cancel: (timer: ReturnType<typeof setTimeout>) => void = timer => clearTimeout(timer),
  ) {
    this.send = send
    this.prefs = prefs
    this.target = target
    this.now = now
    this.later = later
    this.cancel = cancel
  }

  update(prev: Snapshot, next: Snapshot) {
    if (!this.prefs().enabled) return this.reset()
    const where = next.country || (prev.epoch === next.epoch ? prev.country : '') || ''
    const from = where ? `From ${where}` : 'Country unknown'
    const fresh = next.epoch !== prev.epoch

    if (next.phase === 'live' && (prev.phase !== 'live' || fresh)) {
      this.flush()
      this.alert('Stranger connected', `${from}. Say hello.`, 'match', true)
    }

    if (next.phase === 'live' || next.phase === 'ended') {
      const seen = fresh ? 0 : prev.messages.at(-1)?.id ?? 0
      // Message IDs increase within an epoch. Only inspect the appended tail.
      let incoming = 0
      for (let i = next.messages.length - 1; i >= 0 && next.messages[i].id > seen; i--) {
        const message = next.messages[i]
        if (message.mine) continue
        if (!incoming) this.latest = message.text
        incoming++
      }
      if (incoming) {
        this.pending += incoming
        this.where = where
        const wait = this.sentAt + BURST_MS - this.now()
        if (wait <= 0) this.flush()
        else this.timer ??= this.later(() => { this.timer = undefined; this.flush() }, wait)
      }
    }

    if (prev.phase === 'live' && next.phase === 'ended' && !fresh) {
      this.flush()
      const target = this.target()
      this.alert('Stranger left', next.rematch ? `New search in ${next.rematch}s${target ? ' · ' + target : ''}.` : 'Press Next to meet someone new.', null, false)
    }

    if (next.phase === 'paused' && prev.phase !== 'paused') {
      this.flush()
      const target = this.target()
      this.alert('Search paused', `No match${target ? ` in ${target}` : ''} after ${next.skipped} skips. Open TwoStrangers to continue.`, 'default', true)
    }
  }

  // Drop anything waiting, e.g. when the chat closes or notifications are turned off.
  reset() {
    if (this.timer !== undefined) this.cancel(this.timer)
    this.timer = undefined
    this.pending = 0
  }

  private flush() {
    if (this.timer !== undefined) this.cancel(this.timer)
    this.timer = undefined
    const count = this.pending
    if (!count) return
    this.pending = 0
    const title = count === 1 ? 'New message' : `${count} new messages`
    const from = this.where ? `From ${this.where}` : 'From a stranger'
    let body = from
    if (this.prefs().previews) {
      const text = this.latest.replace(/\s+/g, ' ').trim()
      body = text.length > PREVIEW_LIMIT ? text.slice(0, PREVIEW_LIMIT - 1).trimEnd() + '…' : text || from
    }
    this.alert(title, body, null, false, count)
  }

  private alert(title: string, body: string, sound: Alert['sound'], attention: boolean, count = 1) {
    this.sentAt = this.now()
    this.send({ title, body, count, sound, attention })
  }
}
