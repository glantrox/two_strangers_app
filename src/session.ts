import { invoke } from '@tauri-apps/api/core'

import { Filter, SEARCH_POLL_MS, SKIP_LIMIT, type Auto, type Rematch } from './filter'
import { CapacityRetry } from './capacity'
import { blocked, keys, type Incident, type Compatibility } from './compatibility'
import { RegionalSearch, sitePrefs, type Choices, type SitePrefs, type Region } from './matchmaking'
import { flag } from './countries'

const POLL_MS = 180
const READ_NOTICE_MS = 3000
const READ_GRACE_MS = 10000

export type Action =
  | { kind: 'start' | 'read' | 'retry' | 'retryVerification' }
  | { kind: 'showChat' | 'rooms' }
  | { kind: 'send', text: string }
  | { kind: 'next', confirm: boolean }

type Verification = {
  stage: 'loading' | 'challenge' | 'validating' | 'rejected'
  code: number | null
  retryable: boolean
}

export interface Snapshot {
  compatibility?: Compatibility
  online?: { count: number, plus: boolean } | null
  incident?: Incident
  recovering?: boolean
  recoveryNotice?: boolean
  append?: boolean
  failure?: 'layout' | 'startup' | 'connection' | 'close'
  verification?: Verification | null
  delayed?: boolean
  repeatedFailure?: boolean
  epoch: number
  skipped: number
  skipEvent?: { epoch: number, flag: string }
  guardMs?: number
  serverWait?: string
  interestNotice?: string
  rooms?: boolean
  interests?: boolean
  region?: Region
  widened?: boolean
  pendingFlag?: string
  unknownEpoch?: number
  rematch?: number
  canRestart?: boolean
  phase: 'paused' | 'starting' | 'verify' | 'rejected' | 'searching' | 'live' | 'ended' | 'busy' | 'lost' | 'error'
  messages: { id: number, at: number, mine: boolean, text: string }[]
  country: string | null
  typing: boolean
  confirming: boolean
  limit: number
}

// In memory for this session only. No raw DOM text, errors or snapshots.
type Diagnostic = {
  at: number
  phase: Snapshot['phase']
  failure?: Snapshot['failure']
  stage?: Verification['stage']
  code?: number
  delayed: boolean
}

interface Update {
  resuming?: boolean
  counts?: string[]
  accepted?: boolean
  state?: Snapshot
}

export const initial: Snapshot = {
  epoch: 0, skipped: 0, phase: 'starting', country: null, messages: [], typing: false, confirming: false, limit: 1000,
}

// Keep the site's input, Send, and Next events ordered. Stop accepting results as
// soon as the user closes this conversation, including any outstanding polls.
export class Session {
  private stopped = false
  private creating?: Promise<number>
  private generation?: number
  private verificationTimer?: number
  private delayed = false
  readonly diagnostics: Diagnostic[] = []
  private closing?: Promise<void>
  private queue = Promise.resolve()
  private queuedRead?: Promise<boolean>
  private timer?: number
  private startedAt = 0

  private filter = new Filter()
  private regionClock = new RegionalSearch()
  private applied = ''
  private attempted = ''
  private lastTry = 0
  counts: string[] = []
  private capacity = new CapacityRetry()
  private latest?: Compatibility
  private incident?: Incident
  private recovering = false
  private recoveryNotice = false
  private noticeTimer?: number
  private actionVersion = 0
  private raw = initial
  private shown = initial

  constructor(private changed: (snapshot: Snapshot) => void, private country: () => string, private preferences: () => Rematch,
    private choices: () => Choices) {}

  stay = () => {
    if (this.stopped || !this.shown.rematch) return
    this.filter.stay()
    this.emit({ ...this.shown, rematch: 0 })
  }

  private publish() {
    const { phase, verification } = this.shown
    const last = this.diagnostics.at(-1)
    const stage = verification?.stage
    const code = verification?.code ?? undefined
    if (!last || last.phase !== phase || last.stage !== stage || last.code !== code || last.delayed !== this.delayed) {
      this.diagnostics.push({ at: Date.now(), phase, failure: this.shown.failure, stage, code, delayed: this.delayed })
      if (this.diagnostics.length > 32) this.diagnostics.shift()
    }
    const repeatedFailure = phase === 'rejected' && this.diagnostics.filter(d => d.phase === 'rejected').length > 1
    this.changed({ ...this.shown, incident: this.incident, recovering: this.recovering,
      recoveryNotice: this.recoveryNotice, skipped: this.filter.skipped, delayed: this.delayed, repeatedFailure })
  }

  private watchVerification() {
    if (this.verificationTimer !== undefined) return
    this.verificationTimer = window.setTimeout(() => {
      if (this.stopped) return
      this.delayed = true
      this.publish()
    }, 15000)
  }

  private emit(state: Snapshot) {
    if (this.stopped || state === this.shown) return
    // One clock spans the page load and the check. A fresh retry starts
    // its own clock after leaving the rejected state.
    if (state.phase === 'starting' || state.phase === 'verify') {
      this.watchVerification()
    } else {
      clearTimeout(this.verificationTimer)
      this.verificationTimer = undefined
      this.delayed = false
    }
    this.shown = state
    this.publish()
  }

  private loading?: Promise<void>

  // Creates the hidden site view and waits for the page, without pressing the site's Start.
  // The launcher calls it early, when the user heads for Start, so `begin` only has to start.
  // Repeated calls share one load.
  load() {
    return this.loading ??= (async () => {
      // Cancellation waits only for the native view ID, never for page load.
      this.creating = invoke<number>('prepare_chat')
      this.generation = await this.creating
      if (this.stopped) return
      await invoke('await_chat', { generation: this.generation })
    })()
  }

  async begin() {
    this.watchVerification()
    this.publish()
    await this.load()
    if (!this.stopped && await this.act({ kind: 'start' })) this.timer = window.setTimeout(this.watch, 90)
  }

  // Recheck the site before a manual recovery. A late success wins over
  // a stale retry/reload click, even if the widget has already disappeared.
  async recover(): Promise<'handled' | 'reload'> {
    const phase = this.shown.phase
    if (phase === 'paused' || phase === 'error') return 'reload'
    // A pending navigation cannot receive bridge actions yet.
    if (phase === 'starting' && this.delayed && !this.startedAt) return 'reload'
    if (!(await this.act({ kind: 'read' })) || this.shown.phase !== phase) return 'handled'
    if (this.shown.canRestart) return 'reload'
    if (phase === 'lost') {
      if (blocked(this.shown.compatibility, 'retry')) return 'reload'
      await this.act({ kind: 'retry' })
    } else if (phase === 'rejected' && this.shown.verification?.retryable) {
      await this.act({ kind: 'retryVerification' })
    } else if (phase === 'rejected' || ((phase === 'verify' || phase === 'starting') && this.delayed)) {
      return 'reload'
    }
    return 'handled'
  }

  private request(action: Action | Auto | { kind: 'preferences', prefs: SitePrefs } | { kind: 'retryCapacity' } | { kind: 'read', force: true }): Promise<Update> {
    if (action.kind === 'start') {
      const prefs = sitePrefs(this.country(), this.choices())
      this.applied = JSON.stringify(prefs)
      return invoke('chat_action', { generation: this.generation, action: { ...action, prefs } })
    }
    if (action.kind === 'send' || action.kind === 'next') {
      if (action.kind === 'next' && this.raw.guardMs) return Promise.resolve({})
      if (blocked(this.raw.compatibility, 'messages', 'layout') ||
          (action.kind === 'send' ? blocked(this.raw.compatibility, 'send', 'input') : blocked(this.raw.compatibility, 'next'))) return Promise.resolve({})
      if (action.kind === 'next' && this.shown.unknownEpoch !== undefined) {
        return invoke('chat_action', { generation: this.generation, action: { ...action, match: this.shown.unknownEpoch, unknown: true } })
      }
      if (this.shown.phase !== 'live' && this.shown.phase !== 'ended') return Promise.resolve({})
      return invoke('chat_action', { generation: this.generation, action: { ...action, match: this.shown.epoch } })
    }
    return invoke('chat_action', { generation: this.generation, action })
  }

  private interrupt(reason: Incident['reason'], health?: Compatibility) {
    const affected = keys.filter(k => blocked(health, k))
    if (!this.recovering) {
      this.actionVersion++
      this.regionClock.pause(performance.now())
      this.filter.interrupt()
      this.incident = { reason, affected, attempts: 0, outcome: 'checking' }
      this.recovering = true
      this.publish()
    } else if (this.incident) {
      this.incident = { ...this.incident, reason, affected: affected.length ? affected : this.incident.affected }
    }
  }

  // Only retry observations. The ten seconds include the first native read,
  // which can itself wait five seconds for a WebKit callback.
  private async readSnapshot(): Promise<Snapshot | undefined> {
    const start = performance.now()
    const deadline = start + READ_GRACE_MS
    this.noticeTimer ??= window.setTimeout(() => {
      if (this.stopped) return
      if (!this.recovering) this.interrupt('timeout')
      this.recoveryNotice = true
      this.publish()
    }, READ_NOTICE_MS)
    try {
      while (!this.stopped) {
        const remaining = deadline - performance.now()
        if (remaining <= 0) break
        const force = this.recovering || Object.values(this.raw.compatibility ?? {}).includes('recovering')
        if (this.recovering && this.incident) this.incident = { ...this.incident, attempts: this.incident.attempts + 1 }
        let timer: number | undefined
        try {
          const update = await Promise.race([
            this.request(force ? { kind: 'read', force: true } : { kind: 'read' }),
            new Promise<undefined>(resolve => { timer = window.setTimeout(resolve, remaining) }),
          ])
          if (this.stopped) return
          if (!update) { this.interrupt('timeout'); break }
          const state = update.state
          if (state?.compatibility) this.latest = state.compatibility
          if (update.resuming) {
            // A valid reconnect is owned by the service. Keep the view and
            // its draft mounted, and require a full snapshot on return.
            this.interrupt('reconnect')
            return
          }
          if (state?.phase === 'error') this.interrupt('layout', state.compatibility)
          else if (!this.recovering) return state
          else if (state && force) {
            this.recovering = this.recoveryNotice = false
            if (this.incident) this.incident = { ...this.incident, outcome: 'recovered' }
            // Even a reused snapshot must clear the published recovery state.
            return { ...state }
          }
        } catch (error) {
          if (this.stopped) return
          const reason = error instanceof Error ? error.message : error
          if (reason !== 'No response' && reason !== 'Unsupported site response') throw error
          this.interrupt(reason === 'No response' ? 'timeout' : 'response')
        } finally {
          clearTimeout(timer)
        }
        const delay = this.recoveryNotice ? 500 : POLL_MS
        await new Promise(resolve => window.setTimeout(resolve, Math.min(delay, deadline - performance.now())))
      }
      if (!this.stopped) throw new Error(this.incident?.reason === 'layout' ? 'Unsupported layout' : 'No response')
    } finally {
      // A service reconnect may span many successful polls.
      if (!this.recovering || this.stopped) {
        clearTimeout(this.noticeTimer)
        this.noticeTimer = undefined
      }
    }
  }

  // Pref changes go through the same ordered queue as Skip. The site
  // defers a room move during a live chat, including a pending mismatch.
  private async configure(target: string, matched: boolean) {
    const { phase, rooms, interests, compatibility, serverWait } = this.raw
    const choices = this.choices()
    const prefs = sitePrefs(target, choices)
    const now = performance.now()
    const searching = phase === 'searching' || phase === 'live' || phase === 'ended'
    const active = searching && !serverWait && !blocked(compatibility, 'messages', 'layout', 'input', 'next') &&
      !(phase === 'live' && blocked(compatibility, 'country'))
    const widen = this.regionClock.update(target + ':' + choices.mode, active && !!rooms && prefs.r !== 'glb', matched, now)
    if (widen) prefs.r = 'glb'
    const key = JSON.stringify(prefs)
    if (searching && !serverWait && (rooms || interests) && key !== this.applied &&
        (key !== this.attempted || now - this.lastTry >= 3000)) {
      this.attempted = key
      this.lastTry = now
      // Optional site features must never tear down a conversation.
      const result = await this.request({ kind: 'preferences', prefs }).catch(() => undefined)
      this.applied = result?.accepted ? key : ''
    }
    return { region: rooms && this.applied === key ? prefs.r : undefined, widened: widen && this.applied === key }
  }

  private async read() {
    const state = await this.readSnapshot()
    if (this.stopped) return
    if (this.recovering) return
    if (state && state.phase !== 'starting') this.startedAt = 0
    if (this.startedAt && Date.now() - this.startedAt > 10000) throw new Error('Start timed out')
    if (state?.append && state.epoch === this.raw.epoch) {
      state.messages = state.messages.length ? this.raw.messages.concat(state.messages) : this.raw.messages
    }
    if (state) {
      this.raw = state
      // A partial control failure leaves the conversation readable. Record
      // its outcome even when a later poll reports every button as known.
      const affected = keys.filter(k => (k === 'messages' || k === 'next' ||
        (state.phase === 'live' && (k === 'input' || k === 'send'))) && blocked(state.compatibility, k))
      const current = this.incident?.reason === 'controls' && this.incident.outcome === 'checking' ? this.incident : undefined
      if (affected.length && (state.phase === 'live' || state.phase === 'ended')) {
        this.incident = { reason: 'controls', affected, outcome: 'checking', attempts: current ? current.attempts + 1 : 0 }
      } else if (current) {
        this.incident = { ...current, attempts: current.attempts + 1, outcome: 'recovered' }
      }
    }
    const target = this.country()
    const decision = this.filter.decide(this.raw, target ? flag(target) : '', performance.now(), this.preferences())
    const capacity = this.capacity.observe(this.raw.phase, this.raw.compatibility?.retry, performance.now())
    const canRestart = capacity === 'restart'
    const match = decision === 'show' && (this.raw.phase === 'live' || this.raw.phase === 'ended')
    const room = await this.configure(target, match)
    if (this.stopped || target !== this.country()) return
    // Even if the site hasn't mutated, a changed filter can reset the
    // counter, reveal a pending match or accept an unknown country.
    if (!capacity && decision === 'show' && this.raw.phase !== 'searching') {
      if (this.raw.phase !== 'ended') return this.emit(this.raw)
      const rematch = this.filter.remaining
      if (state || this.shown.phase !== 'ended' || this.shown.rematch !== rematch) {
        this.emit({ ...this.raw, rematch })
      }
      return
    }
    let skipEvent: Snapshot['skipEvent']
    if (capacity === 'retry' && decision !== 'pause') {
      await this.request({ kind: 'retryCapacity' })
      if (this.stopped) return
    } else if (typeof decision === 'object') {
      const result = await this.request(decision)
      if (this.stopped || target !== this.country()) return
      if (result.accepted) {
        const before = this.filter.skipped
        this.filter.clicked(decision)
        // Only the final click counts. Keep the hidden peer out of the public chat state.
        const icon = this.raw.country?.match(/^\p{Regional_Indicator}{2}/u)?.[0]
        if (this.filter.skipped > before && icon && !blocked(this.raw.compatibility, 'country')) {
          skipEvent = { epoch: decision.match, flag: icon }
        }
      }
    }
    if (decision === 'pause' || this.filter.skipped >= SKIP_LIMIT) {
      try { await this.closeView() }
      catch { throw new Error('Close failed') }
      this.emit({ ...initial, phase: 'paused' })
      this.stop()
    } else {
      const { compatibility, online, epoch, country, guardMs, confirming, rooms, interests, serverWait } = this.raw
      const pending = this.filter.pending && this.raw.phase === 'live' && !!target
      const icon = pending && !blocked(compatibility, 'country') ? country?.match(/^\p{Regional_Indicator}{2}/u)?.[0] : undefined
      const unknownEpoch = pending && !icon ? epoch : undefined
      if (state || skipEvent || this.shown.phase !== 'searching' || this.shown.skipped !== this.filter.skipped ||
          this.shown.canRestart !== canRestart || this.shown.region !== room.region || this.shown.widened !== room.widened ||
          this.shown.unknownEpoch !== unknownEpoch) {
        this.emit({ ...initial, compatibility, skipped: this.filter.skipped, skipEvent, canRestart, phase: 'searching',
          ...room, rooms, interests, online, serverWait, guardMs, unknownEpoch, pendingFlag: icon, confirming: pending && confirming })
      }
    }
  }

  act = (action: Action): Promise<boolean> => {
    const version = this.actionVersion
    if (action.kind !== 'read' && this.recovering) return Promise.resolve(false)
    if (action.kind === 'read' && this.queuedRead) return this.queuedRead
    this.queuedRead = undefined
    const epoch = this.shown.unknownEpoch ?? this.shown.epoch
    const task = this.queue.then(async () => {
      if (this.queuedRead === task) this.queuedRead = undefined
      if (this.stopped || (action.kind !== 'read' && (this.shown.unknownEpoch ?? this.shown.epoch) !== epoch)) return false
      if (action.kind !== 'read' && (version !== this.actionVersion || this.recovering)) return false
      if (action.kind === 'rooms') {
        this.counts = (await this.request(action).catch(() => undefined))?.counts ?? []
        return true
      }
      if (action.kind === 'showChat') {
        if (this.shown.unknownEpoch !== epoch || !this.filter.reveal(epoch)) return false
        await this.read()
        return true
      }
      const endedNext = action.kind === 'next' && this.shown.phase === 'ended'
      if (action.kind === 'start' || action.kind === 'retry') this.startedAt = Date.now()
      const accepted = action.kind === 'read' || (await this.request(action)).accepted
      if (this.stopped) return false
      if ((action.kind === 'start' || action.kind === 'retry') && !accepted) throw new Error('Start unavailable')
      if (endedNext && accepted) this.filter.advancedManually()
      await this.read()
      return !!accepted && !this.stopped
    }).catch(async error => {
      if (!this.stopped) {
        const reason = error instanceof Error ? error.message : error
        const failure = reason === 'Close failed' ? 'close'
          : this.startedAt ? 'startup'
          : reason === 'Unsupported layout' ? 'layout' : 'connection'
        const cause = reason === 'No response' ? 'timeout' : reason === 'Unsupported site response' ? 'response' : failure
        this.incident = this.recovering && this.incident
          ? { ...this.incident, outcome: 'failed' }
          : { reason: cause, affected: keys.filter(k => blocked(this.latest, k)), attempts: 0, outcome: 'failed' }
        this.recovering = this.recoveryNotice = false
        this.emit({ ...initial, compatibility: this.latest, phase: 'error', failure })
        this.stop()
        // A failed read might have left the verification view on screen.
        await this.closeView().catch(() => {})
      }
      return false
    })
    if (action.kind === 'read') this.queuedRead = task
    this.queue = task.then(() => {})
    return task
  }

  private watch = async () => {
    await this.act({ kind: 'read' })
    if (this.stopped) return
    const slow = ['lost', 'rejected'].includes(this.shown.phase)
    const fast = ['starting', 'verify'].includes(this.shown.phase)
    const filtering = this.shown.phase === 'searching' && this.country()
    this.timer = window.setTimeout(this.watch, slow ? 650 : fast ? 90 : filtering ? SEARCH_POLL_MS : POLL_MS)
  }

  private stop() {
    this.stopped = true
    clearTimeout(this.timer)
    clearTimeout(this.noticeTimer)
    clearTimeout(this.verificationTimer)
  }

  private async closeView() {
    const generation = this.generation ?? await this.creating?.catch(() => undefined)
    if (generation === undefined) return
    return this.closing ??= invoke<void>('close_chat', { generation }).catch(error => {
      this.closing = undefined
      throw error
    })
  }

  async close() {
    this.stop()
    await this.closeView()
  }
}
