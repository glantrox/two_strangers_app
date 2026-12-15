import type { Snapshot } from './session'
import type { Method } from './compatibility'

// Only the site's capacity retry waits. The session's ordered poll loop drives
// this clock, so stopping the session also cancels any pending retry.
export class CapacityRetry {
  private since?: number
  private healthySince?: number
  private retryAt = 0
  private delay = 1000

  observe(phase: Snapshot['phase'], retry: Method | undefined, now: number) {
    // WebKit can take a frame to show the site before it clicks Try again.
    const pending = phase === 'starting' && this.since !== undefined
    if (phase !== 'busy' && !pending) {
      this.since = undefined
      this.healthySince ??= now
      // A brief return to "searching" between refusals isn't a recovery.
      if (phase !== 'searching' || now - this.healthySince >= 10000) {
        this.delay = 1000
        this.retryAt = 0
      }
      return
    }
    this.healthySince = undefined
    if (this.since === undefined) {
      this.since = now
      this.retryAt = Math.max(this.retryAt, now + 1000)
    }
    if (pending || !retry || retry === 'ambiguous' || retry === 'recovering' || retry === 'unavailable') {
      return now - this.since >= 10000 ? 'restart' : 'wait'
    }
    if (now < this.retryAt) return 'wait'
    this.delay = Math.min(this.delay * 2, 15000)
    this.retryAt = now + this.delay
    return 'retry'
  }
}
