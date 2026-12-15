import type { Snapshot } from './session'

export const SKIP_LIMIT = 500
export const SEARCH_POLL_MS = 120
const FLAG_SETTLE_MS = 2 * SEARCH_POLL_MS

export type Auto = { kind: 'auto', match: number, target: string, confirm: boolean, ended: boolean }
export type Decision = 'show' | 'hide' | 'pause' | Auto

export type Rematch = { filtered: boolean, any: boolean, delay: number }
export const defaultRematch: Rematch = { filtered: true, any: false, delay: 3 }

export class Filter {
  remaining = 0
  private stayed = false
  stay() {
    this.stayed = true
    this.remaining = 0
  }
  reveal(epoch: number) {
    if (this.epoch !== epoch || this.advanced) return false
    this.accepted = true
    this.skipped = 0
    return true
  }
  get pending() { return !this.advanced && !this.accepted }
  // Neither a stale flag nor elapsed recovery time may trigger a click.
  interrupt() {
    this.mismatch = ''
    this.endedAt = undefined
  }
  advancedManually() { this.advanced = true }

  skipped = 0
  private epoch = -1
  private accepted = false
  private advanced = false
  private mismatch = ''
  private mismatchSince = 0
  private endedAt?: number
  private nextClick = 0
  private target = ''

  decide(state: Snapshot, target: string, now: number, prefs = defaultRematch): Decision {
    this.remaining = 0
    if (this.target !== target) {
      this.skipped = 0
      this.target = target
      this.mismatch = ''
      this.endedAt = undefined
    }
    if (this.skipped >= SKIP_LIMIT) return 'pause'
    const ended = state.phase === 'ended'
    if (!ended && state.phase !== 'live') return 'show'
    if (state.epoch !== this.epoch) {
      this.epoch = state.epoch
      this.stayed = false
      this.accepted = this.advanced = false
      this.mismatch = ''
      this.endedAt = undefined
    }
    if (this.advanced) return 'hide'
    if (!target || state.country?.startsWith(target)) {
      this.accepted = true
      this.skipped = 0
    }
    if (this.accepted) {
      if (!ended || this.stayed || !(target ? prefs.filtered : prefs.any)) return 'show'
      this.endedAt ??= now
      this.remaining = Math.max(0, Math.ceil((this.endedAt + prefs.delay * 1000 - now) / 1000))
      if (this.remaining) return 'show'
    }
    // The bridge distinguishes an unreliable country detector from a
    // known mismatch. Never turn an uncertain reading into a skip.
    const health = state.compatibility
    if (health && [health.messages, health.input, health.next, ...(!ended ? [health.country] : [])]
        .some(m => m === 'ambiguous' || m === 'unavailable' || m === 'recovering')) {
      this.mismatch = ''
      return this.accepted ? 'show' : 'hide'
    }
    if (!ended) {
      // Start the short wait only when a reliable, different flag appears.
      // A late or corrected banner gets a fresh window before either click.
      const flag = state.country?.match(/^\p{Regional_Indicator}{2}/u)?.[0] ?? ''
      if (flag !== this.mismatch) {
        this.mismatch = flag
        this.mismatchSince = now
      }
      if (!flag || now - this.mismatchSince < FLAG_SETTLE_MS) return 'hide'
    }
    if (state.guardMs || state.serverWait || now < this.nextClick) return this.accepted ? 'show' : 'hide'
    this.nextClick = now + SEARCH_POLL_MS
    return { kind: 'auto', match: state.epoch, target, confirm: state.confirming, ended }
  }

  clicked(action: Auto) {
    if (action.ended || action.confirm) {
      this.advanced = true
      if (!this.accepted) this.skipped++
    }
  }
}
